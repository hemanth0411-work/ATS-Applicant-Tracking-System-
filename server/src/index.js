import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import XLSX from 'xlsx';
import nodemailer from 'nodemailer';
import { randomUUID } from 'node:crypto';
import { COMPANY_TIME_ZONE, SHIFT_START, LATE_GRACE_MINUTES, dateKeyInTimeZone, lateMinutes, observedUsFederalHolidays } from './attendance-time.js';

const app = express();
app.use(helmet());
app.use(cors({ origin: process.env.CLIENT_ORIGIN || true }));
app.use(express.json({ limit: '2mb' }));
app.use(express.urlencoded({ extended: false }));
app.use('/api/auth', rateLimit({ windowMs: 15 * 60 * 1000, limit: 10 }));

const JWT_SECRET = process.env.JWT_SECRET || 'development-only-change-this-secret';
const COMPANY_EMAIL_DOMAIN = (process.env.COMPANY_EMAIL_DOMAIN || 'bestpegausus.com').toLowerCase();
const users = [
  { id: 1, employee_id: 'EMP001', name: 'Alex Morgan', email: 'alex@bestpegausus.com', password_hash: bcrypt.hashSync('Password123!', 10), role: 'Employee', manager_id: 2, active: true },
  { id: 2, employee_id: 'MGR001', name: 'Srikanth', email: 'Srikanth@bestpegausus.com', password_hash: bcrypt.hashSync('Password123!', 10), role: 'Manager', manager_id: null, active: true },
  { id: 3, employee_id: 'HR001', name: 'Jordan HR', email: 'hr@bestpegausus.com', password_hash: bcrypt.hashSync('Password123!', 10), role: 'HR', manager_id: null, active: true },
  { id: 4, employee_id: 'ADM001', name: 'Taylor Admin', email: 'admin@bestpegausus.com', password_hash: bcrypt.hashSync('Password123!', 10), role: 'Admin', manager_id: null, active: true }
];
let attendance = [];
let breakSessions = [];
let leaves = [];
let audit = [];
const leaveActionTokens = new Map();
const breakAllowances = [
  { type: 'Lunch', minutes: 30 },
  { type: 'Break 1', minutes: 20 },
  { type: 'Break 2', minutes: 20 }
];

function breakMinutesForDay(userId, workDate) {
  return breakSessions
    .filter(b => b.user_id === userId && b.work_date === workDate && b.ended_at)
    .reduce((total, b) => total + (new Date(b.ended_at) - new Date(b.started_at)) / 60000, 0);
}

function auth(req, res, next) {
  const token = req.headers.authorization?.replace(/^Bearer /, '');
  if (!token) return res.status(401).json({ error: 'Authentication required' });
  try {
    req.user = jwt.verify(token, JWT_SECRET);
    next();
  } catch {
    res.status(401).json({ error: 'Invalid or expired session' });
  }
}

function requireRole(...roles) {
  return (req, res, next) => roles.includes(req.user.role) ? next() : res.status(403).json({ error: 'Forbidden' });
}

function isoLocal(date) {
  return new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', dateStyle: 'medium', timeStyle: 'short' }).format(date);
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, character => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[character]);
}

function emailTransport() {
  const { SMTP_HOST, SMTP_USER, SMTP_PASSWORD, EMAIL_FROM } = process.env;
  if (!SMTP_HOST || !SMTP_USER || !SMTP_PASSWORD || !EMAIL_FROM) {
    throw new Error('Email is not configured. Set SMTP_HOST, SMTP_USER, SMTP_PASSWORD, and EMAIL_FROM.');
  }
  return {
    transport: nodemailer.createTransport({
      host: SMTP_HOST,
      port: Number(process.env.SMTP_PORT || 587),
      secure: process.env.SMTP_SECURE === 'true',
      auth: { user: SMTP_USER, pass: SMTP_PASSWORD }
    }),
    from: EMAIL_FROM
  };
}

async function sendEmail({ to, subject, text, html }) {
  const { transport, from } = emailTransport();
  await transport.sendMail({ from, to, subject, text, html });
}

function createDecisionToken(leave, action) {
  const id = randomUUID();
  leaveActionTokens.set(id, {
    leaveId: leave.id,
    approverId: leave.approver_id,
    action,
    expiresAt: Date.now() + 7 * 24 * 60 * 60 * 1000,
    processing: false,
    used: false
  });
  return jwt.sign({ sub: String(leave.approver_id), leaveId: leave.id, action, jti: id }, JWT_SECRET, { expiresIn: '7d' });
}

function getDecisionContext(token) {
  let claims;
  try {
    claims = jwt.verify(token, JWT_SECRET);
  } catch {
    return null;
  }
  const actionToken = leaveActionTokens.get(claims.jti);
  if (!actionToken || actionToken.used || actionToken.expiresAt <= Date.now()) return null;
  if (actionToken.leaveId !== claims.leaveId || String(actionToken.approverId) !== claims.sub || actionToken.action !== claims.action) return null;
  const leave = leaves.find(item => item.id === actionToken.leaveId);
  if (!leave || leave.approver_id !== actionToken.approverId) return null;
  return { claims, actionToken, leave };
}

function leaveActionUrl(token) {
  const baseUrl = process.env.PUBLIC_APP_URL;
  if (!baseUrl) throw new Error('Email is not configured. Set PUBLIC_APP_URL for approval links.');
  const parsedUrl = new URL(baseUrl);
  if (!['http:', 'https:'].includes(parsedUrl.protocol)) throw new Error('PUBLIC_APP_URL must use HTTP or HTTPS.');
  return `${baseUrl.replace(/\/+$/, '')}/api/leaves/email-decision?token=${encodeURIComponent(token)}`;
}

async function sendLeaveRequestEmail(leave, applicant, approver, approveToken, rejectToken) {
  const approveUrl = leaveActionUrl(approveToken);
  const rejectUrl = leaveActionUrl(rejectToken);
  const dateRange = leave.start_date === leave.end_date ? leave.start_date : `${leave.start_date} to ${leave.end_date}`;
  const html = `<h2>Leave request awaiting your decision</h2>
    <p><strong>Employee:</strong> ${escapeHtml(applicant.name)} (${escapeHtml(applicant.employee_id)})</p>
    <p><strong>Email:</strong> ${escapeHtml(applicant.email)}</p>
    <p><strong>Leave type:</strong> ${escapeHtml(leave.leave_type)}</p>
    <p><strong>Selected date:</strong> ${escapeHtml(dateRange)}</p>
    <p><strong>Reason:</strong> ${escapeHtml(leave.reason)}</p>
    <p><a href="${escapeHtml(approveUrl)}">Approve</a> &nbsp; <a href="${escapeHtml(rejectUrl)}">Reject</a></p>
    <p>These single-use decision links expire in 7 days. Opening a link requires confirmation before the decision is recorded.</p>`;
  await sendEmail({
    to: approver.email,
    subject: `Leave request from ${applicant.name}`,
    text: `Leave request\nEmployee: ${applicant.name} (${applicant.employee_id})\nEmail: ${applicant.email}\nLeave type: ${leave.leave_type}\nSelected date: ${dateRange}\nReason: ${leave.reason}\nApprove: ${approveUrl}\nReject: ${rejectUrl}`,
    html
  });
}

async function sendLeaveDecisionEmail(leave, status, comment) {
  const applicant = users.find(user => user.id === leave.user_id);
  if (!applicant) throw new Error('Leave request employee was not found.');
  const dateRange = leave.start_date === leave.end_date ? leave.start_date : `${leave.start_date} to ${leave.end_date}`;
  const html = `<h2>Your leave request was ${status.toLowerCase()}</h2>
    <p><strong>Leave date:</strong> ${escapeHtml(dateRange)}</p>
    <p><strong>Reason:</strong> ${escapeHtml(leave.reason)}</p>
    ${comment ? `<p><strong>Manager comment:</strong> ${escapeHtml(comment)}</p>` : ''}`;
  await sendEmail({
    to: applicant.email,
    subject: `Your leave request was ${status.toLowerCase()}`,
    text: `Your leave request for ${dateRange} was ${status.toLowerCase()}.${comment ? ` Manager comment: ${comment}` : ''}`,
    html
  });
}

function validDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value || '')) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function canViewUser(actor, userId) {
  if (actor.role === 'Admin') return true;
  if (String(actor.id) === String(userId)) return true;
  if (actor.role === 'Manager') return users.find(u => u.id === Number(userId))?.manager_id === actor.id;
  return false;
}

app.post('/api/auth/login', (req, res) => {
  const { email, password } = req.body;
  const normalizedEmail = String(email || '').trim().toLowerCase();
  if (!normalizedEmail.endsWith(`@${COMPANY_EMAIL_DOMAIN}`)) return res.status(401).json({ error: 'Use your company email address' });
  const user = users.find(u => u.email.toLowerCase() === normalizedEmail);
  if (!user) return res.status(401).json({ error: 'Incorrect email or password' });
  if (!user.active) return res.status(403).json({ error: 'Account is inactive' });
  if (!bcrypt.compareSync(password || '', user.password_hash)) return res.status(401).json({ error: 'Incorrect email or password' });
  const payload = { id: user.id, name: user.name, employeeId: user.employee_id, email: user.email, role: user.role };
  const token = jwt.sign(payload, JWT_SECRET, { expiresIn: '8h' });
  audit.push({ action: 'login', actor_id: user.id, created_at: new Date() });
  res.json({ token, user: payload });
});

app.get('/api/me', auth, (req, res) => res.json({ user: req.user }));

app.post('/api/attendance/punch', auth, (req, res) => {
  const { action } = req.body;
  const now = new Date();
  const today = dateKeyInTimeZone(now);
  const todaysRecords = attendance.filter(a => a.user_id === req.user.id && dateKeyInTimeZone(a.punch_in) === today);
  const open = todaysRecords.find(a => a.punch_out === null);
  if (action === 'in') {
    if (todaysRecords.length) return res.status(409).json({ error: 'Already punched in today' });
    const record = { id: attendance.length + 1, user_id: req.user.id, punch_in: now, punch_out: null, unpaid_break_minutes: 0 };
    attendance.push(record);
    audit.push({ action: 'punch_in', actor_id: req.user.id, entity_id: record.id, created_at: now });
    return res.status(201).json({ record: { ...record, date: today, late_minutes: lateMinutes(now), punch_in_display: isoLocal(now) } });
  }
  if (action === 'out') {
    if (!open) return res.status(409).json({ error: 'No valid punch-in exists' });
    if (breakSessions.some(b => b.user_id === req.user.id && b.work_date === today && !b.ended_at)) {
      return res.status(409).json({ error: 'End your active break before punching out' });
    }
    open.punch_out = now;
    audit.push({ action: 'punch_out', actor_id: req.user.id, entity_id: open.id, created_at: now });
    return res.json({ record: { ...open, date: today, late_minutes: lateMinutes(open.punch_in), punch_in_display: isoLocal(open.punch_in), punch_out_display: isoLocal(now) } });
  }
  res.status(400).json({ error: 'Action must be in or out' });
});

app.get('/api/attendance/status', auth, (req, res) => {
  const today = dateKeyInTimeZone(new Date());
  const record = attendance.find(a => a.user_id === req.user.id && dateKeyInTimeZone(a.punch_in) === today);
  const late = record ? lateMinutes(record.punch_in) : 0;
  res.json({
    punchedIn: Boolean(record && !record.punch_out),
    punchedToday: Boolean(record),
    punchIn: record?.punch_in || null,
    punchOut: record?.punch_out || null,
    lateMinutes: late,
    late: late > 0,
    expectedStart: SHIFT_START,
    graceMinutes: LATE_GRACE_MINUTES,
    timeZone: COMPANY_TIME_ZONE
  });
});

app.get('/api/breaks', auth, (req, res) => {
  const today = dateKeyInTimeZone(new Date());
  const records = breakSessions
    .filter(b => b.user_id === req.user.id && b.work_date === today)
    .map(b => ({
      type: b.break_type,
      allowanceMinutes: breakAllowances.find(item => item.type === b.break_type).minutes,
      startedAt: b.started_at,
      endedAt: b.ended_at,
      durationMinutes: Number(((new Date(b.ended_at || new Date()) - new Date(b.started_at)) / 60000).toFixed(2))
    }));
  res.json({ date: today, allowances: breakAllowances, breaks: records });
});

app.post('/api/breaks', auth, (req, res) => {
  const { action, type } = req.body;
  if (!['start', 'end'].includes(action) || !breakAllowances.some(item => item.type === type)) {
    return res.status(400).json({ error: 'Choose a valid break and start/end action' });
  }
  const now = new Date();
  const today = dateKeyInTimeZone(now);
  const attendanceToday = attendance.find(a => a.user_id === req.user.id && dateKeyInTimeZone(a.punch_in) === today && !a.punch_out);
  if (!attendanceToday) return res.status(409).json({ error: 'Punch in before tracking a break' });
  const active = breakSessions.find(b => b.user_id === req.user.id && b.work_date === today && !b.ended_at);
  if (action === 'start') {
    if (active) return res.status(409).json({ error: 'End your active break before starting another' });
    if (breakSessions.some(b => b.user_id === req.user.id && b.work_date === today && b.break_type === type)) {
      return res.status(409).json({ error: `${type} has already been recorded today` });
    }
    const record = { id: breakSessions.length + 1, user_id: req.user.id, work_date: today, break_type: type, started_at: now, ended_at: null };
    breakSessions.push(record);
    audit.push({ action: 'break_started', actor_id: req.user.id, entity_id: record.id, created_at: now });
  } else {
    if (!active || active.break_type !== type) return res.status(409).json({ error: 'No matching active break exists' });
    active.ended_at = now;
    audit.push({ action: 'break_ended', actor_id: req.user.id, entity_id: active.id, created_at: now });
  }
  res.json({ date: today, breaks: breakSessions.filter(b => b.user_id === req.user.id && b.work_date === today) });
});

app.get('/api/attendance/calendar', auth, (req, res) => {
  const year = Number(req.query.year);
  const month = Number(req.query.month);
  const employeeId = req.query.employeeId ? Number(req.query.employeeId) : req.user.id;
  if (!Number.isInteger(year) || !Number.isInteger(month) || month < 1 || month > 12) return res.status(400).json({ error: 'A valid year and month are required' });
  if (!canViewUser(req.user, employeeId)) return res.status(403).json({ error: 'Forbidden' });
  const records = attendance.filter(a => {
    if (a.user_id !== employeeId || !a.punch_in) return false;
    const [recordYear, recordMonth] = dateKeyInTimeZone(a.punch_in).split('-').map(Number);
    return recordYear === year && recordMonth === month;
  }).map(a => ({
    ...a,
    date: dateKeyInTimeZone(a.punch_in),
    late_minutes: lateMinutes(a.punch_in),
    punch_in_display: isoLocal(a.punch_in),
    punch_out_display: a.punch_out ? isoLocal(a.punch_out) : null
  }));
  res.json({ records, leave: leaves.filter(l => l.user_id === employeeId) });
});

app.get('/api/presence', auth, requireRole('HR', 'Admin'), (req, res) => {
  const today = dateKeyInTimeZone(new Date());
  const presence = users.filter(u => u.active).map(u => ({
    employeeId: u.employee_id,
    name: u.name,
    present: attendance.some(a => a.user_id === u.id && dateKeyInTimeZone(a.punch_in) === today)
  }));
  res.json({ date: today, employees: presence });
});

app.get('/api/calendar/holidays', auth, (req, res) => {
  const year = Number(req.query.year);
  if (!Number.isInteger(year) || year < 2000 || year > 2100) return res.status(400).json({ error: 'A valid year is required' });
  res.json({ timeZone: COMPANY_TIME_ZONE, holidays: observedUsFederalHolidays(year) });
});

app.post('/api/leaves', auth, async (req, res) => {
  const { leaveType, startDate, endDate, reason } = req.body;
  if (!leaveType || !startDate || !endDate || !reason) return res.status(400).json({ error: 'All leave fields are required' });
  if (!validDate(startDate) || !validDate(endDate)) return res.status(400).json({ error: 'Enter valid leave dates' });
  if (startDate > endDate) return res.status(400).json({ error: 'Start date must not be after end date' });
  const overlap = leaves.some(l => l.user_id === req.user.id && l.status !== 'Rejected' && startDate <= l.end_date && endDate >= l.start_date);
  if (overlap) return res.status(409).json({ error: 'Leave overlaps an existing request' });
  const applicant = users.find(u => u.id === req.user.id);
  const approver = users.find(u => u.id === applicant?.manager_id);
  if (!approver) return res.status(400).json({ error: 'No designated approver is configured' });
  const leave = { id: Math.max(0, ...leaves.map(item => item.id)) + 1, user_id: req.user.id, approver_id: approver.id, leave_type: leaveType, start_date: startDate, end_date: endDate, reason, status: 'Pending', manager_comment: null };
  leaves.push(leave);
  const approveToken = createDecisionToken(leave, 'approve');
  const rejectToken = createDecisionToken(leave, 'reject');
  try {
    await sendLeaveRequestEmail(leave, applicant, approver, approveToken, rejectToken);
  } catch (error) {
    leaves = leaves.filter(item => item !== leave);
    for (const [id, item] of leaveActionTokens) {
      if (item.leaveId === leave.id) leaveActionTokens.delete(id);
    }
    return res.status(503).json({ error: error.message });
  }
  audit.push({ action: 'leave_requested', actor_id: req.user.id, entity_id: leave.id, created_at: new Date() });
  res.status(201).json({ leave });
});

app.get('/api/leaves', auth, (req, res) => {
  let scoped = req.user.role === 'Manager'
    ? leaves.filter(l => l.approver_id === req.user.id)
    : ['Employee', 'HR'].includes(req.user.role)
      ? leaves.filter(l => l.user_id === req.user.id)
      : leaves;
  res.json({ leaves: scoped });
});

app.get('/api/leaves/email-decision', (req, res) => {
  const token = String(req.query.token || '');
  const context = getDecisionContext(token);
  if (!context) return res.status(410).send('<!doctype html><h1>This decision link is invalid, expired, or already used.</h1>');
  if (context.leave.status !== 'Pending') return res.status(409).send('<!doctype html><h1>This leave request has already been decided.</h1>');
  const { leave, claims } = context;
  const applicant = users.find(user => user.id === leave.user_id);
  const actionLabel = claims.action === 'approve' ? 'Approve' : 'Reject';
  const html = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width">
    <title>${actionLabel} leave request</title><body style="font:16px system-ui;max-width:600px;margin:48px auto;padding:24px;color:#303946">
    <h1>${actionLabel} leave request?</h1>
    <p><strong>Employee:</strong> ${escapeHtml(applicant.name)} (${escapeHtml(applicant.employee_id)})</p>
    <p><strong>Dates:</strong> ${escapeHtml(leave.start_date)}${leave.end_date === leave.start_date ? '' : ` to ${escapeHtml(leave.end_date)}`}</p>
    <p><strong>Reason:</strong> ${escapeHtml(leave.reason)}</p>
    <form method="post" action="/api/leaves/email-decision">
      <input type="hidden" name="token" value="${escapeHtml(token)}">
      <button style="padding:12px 18px;background:${claims.action === 'approve' ? '#15803d' : '#b91c1c'};color:white;border:0;border-radius:6px;font-weight:700">${actionLabel} leave</button>
    </form></body></html>`;
  res.type('html').send(html);
});

app.post('/api/leaves/email-decision', async (req, res) => {
  const context = getDecisionContext(String(req.body.token || ''));
  if (!context) return res.status(410).send('<!doctype html><h1>This decision link is invalid, expired, or already used.</h1>');
  const { actionToken, leave, claims } = context;
  if (actionToken.processing) return res.status(409).send('<!doctype html><h1>This decision is already being processed.</h1>');
  if (leave.status !== 'Pending') return res.status(409).send('<!doctype html><h1>This leave request has already been decided.</h1>');

  actionToken.processing = true;
  const status = claims.action === 'approve' ? 'Approved' : 'Rejected';
  try {
    await sendLeaveDecisionEmail(leave, status, 'Decision recorded from the manager email link.');
  } catch (error) {
    actionToken.processing = false;
    return res.status(503).send(`<!doctype html><h1>Decision not recorded</h1><p>${escapeHtml(error.message)}</p><p>You can retry this link after email delivery is restored.</p>`);
  }
  leave.status = status;
  leave.manager_comment = 'Decision recorded from the manager email link.';
  leave.decided_at = new Date();
  actionToken.processing = false;
  actionToken.used = true;
  audit.push({ action: `leave_${status.toLowerCase()}`, actor_id: leave.approver_id, entity_id: leave.id, created_at: new Date() });
  res.type('html').send(`<!doctype html><html lang="en"><meta charset="utf-8"><title>Decision recorded</title><body style="font:16px system-ui;max-width:600px;margin:48px auto;padding:24px;color:#303946"><h1>Leave ${status.toLowerCase()}</h1><p>The employee has been notified. You may close this page.</p></body></html>`);
});

app.patch('/api/leaves/:id', auth, requireRole('Manager', 'Admin'), async (req, res) => {
  const leave = leaves.find(l => l.id === Number(req.params.id));
  if (!leave) return res.status(404).json({ error: 'Leave request not found' });
  if (req.user.role === 'Manager' && leave.approver_id !== req.user.id) return res.status(403).json({ error: 'Only the assigned manager can decide this request' });
  const { status, comment } = req.body;
  if (!['Approved', 'Rejected'].includes(status)) return res.status(400).json({ error: 'Status must be Approved or Rejected' });
  if (leave.status !== 'Pending') return res.status(409).json({ error: 'Leave request has already been decided' });
  try {
    await sendLeaveDecisionEmail(leave, status, comment || '');
  } catch (error) {
    return res.status(503).json({ error: error.message });
  }
  leave.status = status;
  leave.manager_comment = comment || null;
  leave.decided_at = new Date();
  audit.push({ action: `leave_${status.toLowerCase()}`, actor_id: req.user.id, entity_id: leave.id, created_at: new Date() });
  res.json({ leave });
});

app.get('/api/overtime', auth, (req, res) => {
  if (!['HR', 'Admin'].includes(req.user.role)) return res.status(403).json({ error: 'Overtime reports are available to HR and Admin only' });
  const scopedUsers = req.query.employeeId
    ? users.filter(user => user.id === Number(req.query.employeeId))
    : users;
  if (req.query.employeeId && !scopedUsers.length) return res.status(404).json({ error: 'Employee not found' });
  const userById = new Map(scopedUsers.map(user => [user.id, user]));
  const rows = attendance.filter(a => userById.has(a.user_id) && a.punch_out).map(a => {
    const gross = (new Date(a.punch_out) - new Date(a.punch_in)) / 3600000;
    const workDate = dateKeyInTimeZone(a.punch_in);
    const breakMinutes = breakMinutesForDay(a.user_id, workDate);
    const net = Math.max(0, gross - breakMinutes / 60);
    const employee = userById.get(a.user_id);
    return { employeeId: employee.employee_id, employeeName: employee.name, date: workDate, punchIn: isoLocal(a.punch_in), punchOut: isoLocal(a.punch_out), netHours: Number(net.toFixed(2)), standardHours: 8, overtimeHours: Number(Math.max(0, net - 8).toFixed(2)), breakMinutes: Number(breakMinutes.toFixed(2)) };
  });
  res.json({ rows });
});

app.get('/api/reports/monthly.xlsx', auth, (req, res) => {
  if (!['HR', 'Admin'].includes(req.user.role)) return res.status(403).json({ error: 'Monthly reports are available to HR and Admin only' });
  const year = Number(req.query.year);
  const month = Number(req.query.month);
  if (!Number.isInteger(year) || !Number.isInteger(month) || month < 1 || month > 12) return res.status(400).json({ error: 'A valid year and month are required' });
  const reportUsers = users.filter(user => user.active);
  const reportUserIds = new Set(reportUsers.map(user => user.id));
  const summary = reportUsers.map(u => {
    const rows = attendance.filter(a => a.user_id === u.id && dateKeyInTimeZone(a.punch_in).startsWith(`${year}-${String(month).padStart(2, '0')}`));
    const approved = leaves.filter(l => l.user_id === u.id && l.status === 'Approved');
    return {
      'Employee ID': u.employee_id,
      'Employee Name': u.name,
      'Working Days': 22,
      'Present Days': rows.filter(a => a.punch_out).length,
      'Approved Leave Days': approved.length,
      Holidays: 0,
      'Late Login Count': rows.filter(a => lateMinutes(a.punch_in) > 0).length,
      'Total Working Hours': rows.reduce((sum, a) => sum + (a.punch_out ? Math.max(0, (new Date(a.punch_out) - new Date(a.punch_in)) / 3600000 - breakMinutesForDay(a.user_id, dateKeyInTimeZone(a.punch_in)) / 60) : 0), 0),
      'Total Overtime': rows.reduce((sum, a) => sum + (a.punch_out ? Math.max(0, (new Date(a.punch_out) - new Date(a.punch_in)) / 3600000 - breakMinutesForDay(a.user_id, dateKeyInTimeZone(a.punch_in)) / 60 - 8) : 0), 0)
    };
  });
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(summary), 'Summary');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(attendance.filter(a => reportUserIds.has(a.user_id) && a.punch_in && dateKeyInTimeZone(a.punch_in).startsWith(`${year}-${String(month).padStart(2, '0')}`)).map(a => ({
    Date: a.punch_in ? dateKeyInTimeZone(a.punch_in) : '',
    Status: a.punch_out ? 'Completed' : 'Present',
    'Punch In': a.punch_in ? isoLocal(a.punch_in) : '',
    'Punch Out': a.punch_out ? isoLocal(a.punch_out) : '',
    'Break Minutes': breakMinutesForDay(a.user_id, dateKeyInTimeZone(a.punch_in)),
    'Net Hours': a.punch_out ? Number(Math.max(0, (new Date(a.punch_out) - new Date(a.punch_in)) / 3600000 - breakMinutesForDay(a.user_id, dateKeyInTimeZone(a.punch_in)) / 60).toFixed(2)) : 0,
    'Late Minutes': lateMinutes(a.punch_in),
    'Overtime Hours': a.punch_out ? Number(Math.max(0, (new Date(a.punch_out) - new Date(a.punch_in)) / 3600000 - breakMinutesForDay(a.user_id, dateKeyInTimeZone(a.punch_in)) / 60 - 8).toFixed(2)) : 0
  }))), 'Daily Attendance');
  const buffer = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="attendance-${year}-${month}.xlsx"`);
  audit.push({ action: 'monthly_report_export', actor_id: req.user.id, created_at: new Date() });
  res.send(buffer);
});

app.get('/api/admin/users', auth, requireRole('Admin'), (req, res) => res.json({ users: users.map(({ password_hash, ...u }) => u) }));
app.patch('/api/admin/users/:id', auth, requireRole('Admin'), (req, res) => {
  const user = users.find(u => u.id === Number(req.params.id));
  if (!user) return res.status(404).json({ error: 'User not found' });
  if (typeof req.body.active === 'boolean') user.active = req.body.active;
  audit.push({ action: 'user_status_changed', actor_id: req.user.id, entity_id: user.id, created_at: new Date() });
  res.json({ user: { ...user, password_hash: undefined } });
});

const port = process.env.PORT || 4000;
app.listen(port, () => console.log(`Attendance API listening on http://localhost:${port}`));
