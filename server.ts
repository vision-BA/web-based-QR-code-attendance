import 'dotenv/config';
import express from 'express';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer as createViteServer } from 'vite';
import { asc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { db } from './src/db/index.ts';
import { departments, users } from './src/db/schema.ts';
import {
  type AuthRequest,
  requireActualAdmin,
  requireAuth,
  writeAuditLog,
} from './src/middleware/auth.ts';
import { hashPassword, verifyPassword } from './src/lib/security.ts';
import { academicRouter } from './src/server/routes-academic.ts';
import { attendanceRouter } from './src/server/routes-attendance.ts';
import { reportsRouter } from './src/server/routes-reports.ts';
import { formatDbError, getSystemSettings } from './src/server/helpers.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);

  app.use(
    helmet({
      contentSecurityPolicy: false,
      crossOriginEmbedderPolicy: false,
      frameguard: false, // Required for AI Studio iFrame preview
    })
  );

  app.use(express.json({ limit: '2mb' }));

  const apiLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 240,
    standardHeaders: true,
    legacyHeaders: false,
  });
  app.use('/api', apiLimiter);

  // Public health check (no DB probe on boot)
  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', service: 'quorum-attendance' });
  });

  // --- Auth & Profile ---
  app.get('/api/auth/me', requireAuth, async (req: AuthRequest, res) => {
    try {
      const settings = await getSystemSettings();
      let departmentName: string | null = null;
      if (req.effectiveUser?.departmentId) {
        const [d] = await db
          .select({ name: departments.name, code: departments.code })
          .from(departments)
          .where(eq(departments.id, req.effectiveUser.departmentId))
          .limit(1);
        departmentName = d ? `${d.name} (${d.code})` : null;
      }
      res.json({
        actualUser: req.actualUser,
        user: req.effectiveUser,
        departmentName,
        isPreviewMode: req.isPreviewMode ?? false,
        institutionName: settings.institutionName,
        lowAttendanceThresholdPercent: settings.lowAttendanceThresholdPercent,
      });
    } catch (err) {
      res.status(500).json({ error: formatDbError(err, 'Failed to fetch account profile.') });
    }
  });

  const profileSchema = z.object({
    fullName: z.string().trim().min(2).max(120),
    phone: z.string().trim().max(40).optional().default(''),
  });

  app.patch('/api/auth/profile', requireAuth, async (req: AuthRequest, res) => {
    const parsed = profileSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid profile data.' });
      return;
    }
    try {
      const targetId = req.effectiveUser!.id;
      const [updated] = await db
        .update(users)
        .set({
          fullName: parsed.data.fullName,
          phone: parsed.data.phone,
          updatedAt: new Date(),
        })
        .where(eq(users.id, targetId))
        .returning();
      await writeAuditLog({
        req,
        action: 'PROFILE_UPDATED',
        entityType: 'USER',
        entityId: targetId,
        newValue: { fullName: parsed.data.fullName, phone: parsed.data.phone },
      });
      res.json({
        user: {
          ...req.effectiveUser!,
          fullName: updated!.fullName,
          phone: updated!.phone,
        },
      });
    } catch (err) {
      res.status(500).json({ error: formatDbError(err, 'Failed to update profile.') });
    }
  });

  const passwordSchema = z.object({
    currentPassword: z.string().optional(),
    newPassword: z.string().min(8, 'New password must be at least 8 characters.').max(120),
  });

  app.post('/api/auth/change-password', requireAuth, async (req: AuthRequest, res) => {
    const parsed = passwordSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid password input.' });
      return;
    }
    try {
      const userId = req.actualUser!.id;
      const [row] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
      if (!row) {
        res.status(404).json({ error: 'User not found.' });
        return;
      }
      if (row.passwordHash && (!parsed.data.currentPassword || !verifyPassword(parsed.data.currentPassword, row.passwordHash))) {
        res.status(400).json({ error: 'Current password is incorrect.' });
        return;
      }
      await db
        .update(users)
        .set({ passwordHash: hashPassword(parsed.data.newPassword), updatedAt: new Date() })
        .where(eq(users.id, userId));
      await writeAuditLog({
        req,
        action: 'PASSWORD_UPDATED',
        entityType: 'USER',
        entityId: userId,
        reason: 'User updated secondary account passphrase',
      });
      res.json({ updated: true });
    } catch (err) {
      res.status(500).json({ error: formatDbError(err, 'Failed to update password.') });
    }
  });

  app.get('/api/admin/preview-accounts', requireAuth, requireActualAdmin, async (_req, res) => {
    try {
      const rows = await db
        .select({
          id: users.id,
          email: users.email,
          fullName: users.fullName,
          role: users.role,
          departmentName: departments.name,
          departmentCode: departments.code,
        })
        .from(users)
        .leftJoin(departments, eq(users.departmentId, departments.id))
        .where(eq(users.isActive, true))
        .orderBy(asc(users.role), asc(users.id));

      const admins = rows.filter((r) => r.role === 'ADMIN').slice(0, 1);
      const lecturers = rows.filter((r) => r.role === 'LECTURER').slice(0, 2);
      const hods = rows.filter((r) => r.role === 'HOD').slice(0, 2);
      const studentsList = rows.filter((r) => r.role === 'STUDENT').slice(0, 3);
      res.json({ accounts: [...admins, ...lecturers, ...hods, ...studentsList] });
    } catch (err) {
      res.status(500).json({ error: formatDbError(err, 'Failed to load role accounts.') });
    }
  });

  // Mount domain routers
  app.use('/api', academicRouter);
  app.use('/api', attendanceRouter);
  app.use('/api', reportsRouter);

  // Unknown API routes -> JSON 404
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  // Vite in dev, static dist in production
  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  const port = Number(process.env.PORT ?? 3000);
  app.listen(port, '0.0.0.0', () => {
    console.log(`Quorum Attendance server listening on http://0.0.0.0:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
