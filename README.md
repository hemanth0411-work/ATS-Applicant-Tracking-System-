# Employee Attendance & Leave Management System

A role-based attendance and leave management web application with a React dashboard and Express API.

## Features

- Employee, Manager, HR, and Admin roles
- Secure login with JWT and bcrypt password hashing
- Punch in/punch out controls and duplicate-action prevention
- Personal tracking for a 30-minute lunch and two 20-minute breaks
- Recorded break duration deducted from net working hours and overtime
- Monthly attendance calendar with status colours and labels
- Manager-routed leave requests and approval decisions
- Calendar-click leave requests with manager email approval/rejection links
- Pending/rejected leave remains grey; approved leave turns green automatically
- Daily/weekly overtime calculations
- Monthly `.xlsx` exports
- America/New_York timezone display
- Late-login calculation from the configured 9:00 AM shift start
- HR presence-only workforce view
- PostgreSQL SQL schema and role-protected API endpoints

## Run locally

```bash
npm install
npm run dev
```

- Web: http://localhost:5173
- API: http://localhost:4000

The development server includes in-memory demo data so it can run without PostgreSQL. Set `DATABASE_URL` when connecting a production PostgreSQL deployment and initialize `server/sql/schema.sql`.

## Demo accounts

All demo accounts use password `Password123!`.

- Employee: alex@bestpegausus.com
- Manager: Srikanth@bestpegausus.com
- HR: hr@bestpegausus.com
- Admin: admin@bestpegausus.com

## Production configuration

Set `JWT_SECRET`, `CLIENT_ORIGIN`, `PORT`, `DATABASE_URL`, `COMPANY_EMAIL_DOMAIN`, `SHIFT_START`, `LATE_GRACE_MINUTES`, `PUBLIC_APP_URL`, `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASSWORD`, and `EMAIL_FROM`. Leave submission fails clearly if SMTP or the public URL is not configured. Manager email links are signed, expire after seven days, and are single-use. Opening a link shows a confirmation page; the decision is recorded only when the manager confirms, preventing email security scanners from approving requests. The employee calendar refreshes every 10 seconds so decisions made from the email appear automatically. HR can view workforce presence, overtime, and monthly reports; employees and managers cannot access overtime or monthly reports. Login is restricted to the configured company email domain. The initial holiday list uses observed US federal holidays; confirm the company's region-specific holiday calendar before launch. Configure HTTPS, a persistent PostgreSQL database, password-reset delivery, grace periods, break rules, and overtime policy before launch.
