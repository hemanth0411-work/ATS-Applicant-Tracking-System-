import React, { useEffect, useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { CalendarDays, Clock3, Download, LayoutDashboard, LogOut, UserRound, Users, Settings, BriefcaseBusiness, Bell, ChevronLeft, ChevronRight, Check, X, FileText, Coffee } from 'lucide-react';
import './styles.css';

const API = '/api';
const token = () => localStorage.getItem('attendanceToken');
const request = async (path, options = {}) => {
  const res = await fetch(`${API}${path}`, {
    ...options,
    headers: { 'Content-Type': 'application/json', ...(token() ? { Authorization: `Bearer ${token()}` } : {}), ...options.headers }
  });
  if (!res.ok) throw new Error((await res.json()).error || 'Request failed');
  return res.json();
};

function Login({ onLogin }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const submit = async e => {
    e.preventDefault();
    setLoading(true); setError('');
    try {
      const data = await request('/auth/login', { method: 'POST', body: JSON.stringify({ email, password }) });
      localStorage.setItem('attendanceToken', data.token);
      onLogin(data.user);
    } catch (err) { setError(err.message); }
    finally { setLoading(false); }
  };
  return <main className="login-page">
    <section className="login-card">
      <div className="brand-mark"><span>BP</span></div>
      <h1>Best Pegausus</h1>
      <p>Employee Attendance & Leave</p>
      <form onSubmit={submit}>
        {error && <div className="alert error">{error}</div>}
        <label>Company Email<input type="email" value={email} onChange={e => setEmail(e.target.value)} placeholder="name@company.com" required /></label>
        <label>Password<input type="password" value={password} onChange={e => setPassword(e.target.value)} placeholder="Enter password" required /></label>
        <button className="primary full" disabled={loading}>{loading ? 'Signing in...' : 'Login'}</button>
        <button type="button" className="link-button">Forgot Password?</button>
      </form>
      <div className="demo">Demo: Alex Morgan / Password123!</div>
    </section>
  </main>;
}

function newYorkToday() {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date());
  const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
  return new Date(Number(values.year), Number(values.month) - 1, Number(values.day));
}

function Calendar({ records, leaves, holidays, onMonthChange, onDateClick }) {
  const [month, setMonth] = useState(newYorkToday());
  const year = month.getFullYear(), monthIndex = month.getMonth();
  useEffect(() => { onMonthChange(year, monthIndex + 1); }, [year, monthIndex]);
  const days = new Date(year, monthIndex + 1, 0).getDate();
  const first = new Date(year, monthIndex, 1).getDay();
  const cells = [...Array(first)].map((_, i) => <div key={`blank-${i}`} className="day blank" />);
  for (let day = 1; day <= days; day++) {
    const date = `${year}-${String(monthIndex + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    const leave = leaves.find(l => date >= l.start_date && date <= l.end_date);
    const record = records.find(r => (r.date || r.punch_in?.slice(0, 10)) === date);
    const weekday = new Date(Date.UTC(year, monthIndex, day)).getUTCDay();
    const weekend = weekday === 0 || weekday === 6;
    const holiday = holidays?.[date];
    let status = '', cls = '';
    if (leave?.status === 'Approved') { status = 'Approved leave'; cls = 'leave-approved'; }
    else if (leave?.status === 'Pending') { status = 'Pending'; cls = 'leave-pending'; }
    else if (leave?.status === 'Rejected') { status = 'Rejected'; cls = 'leave-rejected'; }
    else if (record) { status = record.punch_out ? 'Completed' : 'Present'; cls = record.punch_out ? 'completed' : 'present'; }
    else if (holiday) { status = holiday; cls = 'weekend'; }
    else if (weekend) { status = 'Weekend'; cls = 'weekend'; }
    const context = record && (holiday || weekend) ? `Worked · ${holiday || 'Weekend'}` : status;
    cells.push(<div
      className={`day ${cls} ${onDateClick ? 'selectable' : ''}`}
      key={day}
      role={onDateClick ? 'button' : undefined}
      tabIndex={onDateClick ? 0 : undefined}
      aria-label={onDateClick ? `Apply for leave on ${date}` : undefined}
      onClick={() => onDateClick?.(date)}
      onKeyDown={event => {
        if (onDateClick && (event.key === 'Enter' || event.key === ' ')) {
          event.preventDefault();
          onDateClick(date);
        }
      }}
    ><span>{day}</span>{status && <small title={context}>{context}</small>}</div>);
  }
  return <section className="card calendar-card">
    <div className="card-heading">
      <h3>Attendance Calendar</h3>
      <div className="calendar-nav">
        <button onClick={() => setMonth(new Date(year, monthIndex - 1, 1))}><ChevronLeft size={18}/></button>
        <strong>{month.toLocaleString('en-US', { month: 'long', year: 'numeric' })}</strong>
        <button onClick={() => setMonth(new Date(year, monthIndex + 1, 1))}><ChevronRight size={18}/></button>
      </div>
    </div>
    <div className="weekday-row">{['Sun','Mon','Tue','Wed','Thu','Fri','Sat'].map(d => <b key={d}>{d}</b>)}</div>
    <div className="calendar-grid">{cells}</div>
  </section>;
}

function App({ user, onLogout }) {
  const [page, setPage] = useState('Dashboard');
  const [calendarMonth, setCalendarMonth] = useState(newYorkToday());
  const [selectedLeaveDate, setSelectedLeaveDate] = useState(null);
  const [status, setStatus] = useState({ punchedIn: false });
  const [calendar, setCalendar] = useState({ records: [], leave: [] });
  const [leaves, setLeaves] = useState([]);
  const [overtime, setOvertime] = useState([]);
  const [holidays, setHolidays] = useState({});
  const [presence, setPresence] = useState([]);
  const [breakData, setBreakData] = useState({ allowances: [], breaks: [] });

  const load = async () => {
    const year = calendarMonth.getFullYear();
    const month = calendarMonth.getMonth() + 1;
    const [s, c, l, o, h, p, b] = await Promise.all([
      request('/attendance/status'),
      request(`/attendance/calendar?year=${year}&month=${month}`),
      request('/leaves'),
      ['HR', 'Admin'].includes(user.role) ? request('/overtime') : Promise.resolve({ rows: [] }),
      request(`/calendar/holidays?year=${year}`),
      user.role === 'HR' ? request('/presence') : Promise.resolve({ employees: [] }),
      request('/breaks')
    ]);
    setStatus(s); setCalendar(c); setLeaves(l.leaves); setOvertime(o.rows); setHolidays(h.holidays); setPresence(p.employees); setBreakData(b);
  };
  useEffect(() => { load().catch(console.error); }, [user.id, calendarMonth]);

  const loadCalendarMonth = async (year, month) => {
    setCalendarMonth(new Date(year, month - 1, 1));
    const [data, holidayData] = await Promise.all([
      request(`/attendance/calendar?year=${year}&month=${month}`),
      request(`/calendar/holidays?year=${year}`)
    ]);
    setCalendar(data);
    setHolidays(holidayData.holidays);
  };

  useEffect(() => {
    const year = calendarMonth.getFullYear();
    const month = calendarMonth.getMonth() + 1;
    const refreshCalendar = async () => {
      const [data, leaveData] = await Promise.all([
        request(`/attendance/calendar?year=${year}&month=${month}`),
        request('/leaves')
      ]);
      setCalendar(data);
      setLeaves(leaveData.leaves);
    };
    const interval = setInterval(() => refreshCalendar().catch(console.error), 10000);
    return () => clearInterval(interval);
  }, [user.id, calendarMonth]);

  const punch = async action => {
    await request('/attendance/punch', { method: 'POST', body: JSON.stringify({ action }) });
    await load();
  };
  const nav = useMemo(() => {
    const common = [{ label: 'Dashboard', icon: LayoutDashboard }, { label: 'Attendance Calendar', icon: CalendarDays }, { label: 'Breaks', icon: Coffee }];
    if (user.role === 'Employee') return [...common, { label: 'Apply for Leave', icon: BriefcaseBusiness }, { label: 'My Profile', icon: UserRound }];
    if (user.role === 'HR') return [{ label: 'Dashboard', icon: LayoutDashboard }, { label: 'Employee Attendance', icon: Users }, { label: 'Breaks', icon: Coffee }, { label: 'Overtime Report', icon: Clock3 }, { label: 'Monthly Reports', icon: FileText }];
    if (user.role === 'Manager') return [...common, { label: 'Team Attendance', icon: Users }, { label: 'Leave Approvals', icon: BriefcaseBusiness }];
    return [...common, { label: 'User Management', icon: Users }, { label: 'Roles & Permissions', icon: UserRound }, { label: 'Holiday & Shift Settings', icon: Settings }, { label: 'Audit Logs / Reports', icon: FileText }];
  }, [user.role]);

  return <div className="app-shell">
    <aside>
      <div className="side-brand"><div className="mini-logo">BP</div><span>Best Pegausus</span></div>
      <nav>{nav.map(({ label, icon: Icon }) => <button key={label} className={page === label ? 'active' : ''} onClick={() => setPage(label)}><Icon size={18}/>{label}</button>)}</nav>
    </aside>
    <section className="main">
      <header><div><h2>{page}</h2><p>{newYorkToday().toLocaleDateString('en-US', { weekday:'long', month:'long', day:'numeric', year:'numeric' })}</p></div>
        <div className="header-actions"><button className="icon-button"><Bell size={19}/></button><div className="avatar">{user.name.split(' ').map(n => n[0]).join('').slice(0,2)}</div><div className="identity"><b>{user.name}</b><span>{user.employeeId} · {user.role}</span></div><button className="icon-button" title="Logout" onClick={onLogout}><LogOut size={19}/></button></div>
      </header>
      <main className="content">
        {(page === 'Dashboard' || page === 'Attendance Calendar') && <>
          {page === 'Dashboard' && <section className="dashboard-top">
            <div className="punch-card">
              <div><span className="eyebrow">TODAY'S STATUS · 9:00 AM ET START</span><h3>{status.punchedIn ? 'Currently Working' : status.punchOut ? 'Workday Completed' : 'Ready to Punch In'}</h3>
                {status.punchIn && <p className="punch-time">Punch in: {new Intl.DateTimeFormat('en-US',{timeZone:'America/New_York',hour:'numeric',minute:'2-digit'}).format(new Date(status.punchIn))} ET · {status.late ? 'Late' : 'On time'}</p>}
                {status.punchIn && <p className={status.late ? 'late-message' : 'punch-time'}>{status.late ? `Late by ${Math.floor(status.lateMinutes/60)}h ${status.lateMinutes%60}m` : `On time · Scheduled ${status.expectedStart} ET`}</p>}
                {status.punchOut && <p className="punch-time">Punch out: {new Intl.DateTimeFormat('en-US',{timeZone:'America/New_York',hour:'numeric',minute:'2-digit'}).format(new Date(status.punchOut))} ET</p>}
              </div>
              <div className={`status-orb ${status.punchedIn ? 'working' : ''}`}><Clock3 size={24}/></div>
              <div className="punch-actions">
                <button className="primary" disabled={status.punchedToday} onClick={() => punch('in')}>Punch In</button>
                <button className="secondary" disabled={!status.punchedIn} onClick={() => punch('out')}>Punch Out</button>
              </div>
            </div>
            <div className="metric-grid">
              <div className="metric"><span>Present Days</span><b>{calendar.records.filter(r => r.punch_out).length}</b><small>This month</small></div>
              <div className="metric"><span>Late Logins</span><b>{calendar.records.filter(r => r.late_minutes > 0).length}</b><small>This month</small></div>
              {['HR', 'Admin'].includes(user.role) && <div className="metric"><span>Overtime</span><b>{overtime.reduce((s,r) => s+r.overtimeHours,0).toFixed(1)}h</b><small>Calculated</small></div>}
            </div>
          </section>}
          <Calendar
            records={calendar.records}
            leaves={calendar.leave || leaves}
            holidays={holidays}
            onMonthChange={loadCalendarMonth}
            onDateClick={user.role === 'Employee' ? setSelectedLeaveDate : undefined}
          />
        </>}
        {page === 'Employee Attendance' && user.role === 'HR' && <PresencePage employees={presence}/>}
        {page === 'Breaks' && <BreakPage data={breakData} status={status} reload={load}/>}
        {page === 'Leave Approvals' || page === 'Apply for Leave' ? <LeavePage role={user.role} leaves={leaves} reload={load} /> : null}
        {page.includes('Overtime') && ['HR', 'Admin'].includes(user.role) && <OvertimePage rows={overtime} role={user.role}/>}
        {(page.includes('Report') || page.includes('Monthly')) && <ReportPage user={user}/>}
      </main>
    </section>
    {selectedLeaveDate && <LeaveModal
      initialDate={selectedLeaveDate}
      close={() => setSelectedLeaveDate(null)}
      reload={() => loadCalendarMonth(Number(selectedLeaveDate.slice(0, 4)), Number(selectedLeaveDate.slice(5, 7)))}
    />}
  </div>;
}

function PresencePage({ employees }) {
  return <section className="card table-card">
    <div className="card-heading"><div><h3>Employee Presence</h3><p>HR view is limited to whether each employee is present today.</p></div></div>
    <div className="table-wrap"><table><thead><tr><th>Employee</th><th>Presence</th></tr></thead><tbody>
      {employees.length === 0 && <tr><td colSpan="2" className="empty">No company users found</td></tr>}
      {employees.map(employee => <tr key={employee.employeeId}><td>{employee.name}</td><td><span className={`badge ${employee.present ? 'approved' : 'rejected'}`}>{employee.present ? 'Present' : 'Not present'}</span></td></tr>)}
    </tbody></table></div>
  </section>;
}

function BreakPage({ data, status, reload }) {
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const active = data.breaks.find(item => !item.endedAt);
  const updateBreak = async (action, type) => {
    setSaving(true);
    setError('');
    try {
      await request('/breaks', { method: 'POST', body: JSON.stringify({ action, type }) });
      await reload();
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };
  const totalMinutes = data.breaks.reduce((sum, item) => sum + item.durationMinutes, 0);
  return <section className="breaks-page">
    <div className="card-heading break-page-heading"><div><h3>Daily Breaks</h3><p>Track your 30-minute lunch and two 20-minute breaks. Recorded break time is deducted from net hours and overtime.</p></div><span className="break-total">{totalMinutes.toFixed(0)} min taken</span></div>
    {!status.punchedIn && <div className="alert">Punch in before starting a break.</div>}
    {error && <div className="alert error">{error}</div>}
    <div className="break-cards">{data.allowances.map(allowance => {
      const record = data.breaks.find(item => item.type === allowance.type);
      const isActive = record && !record.endedAt;
      const duration = record?.durationMinutes || 0;
      const remaining = Math.max(0, allowance.minutes - duration);
      return <article className="card break-card" key={allowance.type}>
        <div className="break-card-top"><div className="break-icon"><Coffee size={19}/></div><span>{allowance.minutes} min allowed</span></div>
        <h3>{allowance.type}</h3>
        <p>{!record ? 'Not started today' : isActive ? `Started ${new Intl.DateTimeFormat('en-US',{timeZone:'America/New_York',hour:'numeric',minute:'2-digit'}).format(new Date(record.startedAt))} ET` : `${duration.toFixed(0)} minutes recorded`}</p>
        {record?.endedAt && <small>{remaining ? `${remaining.toFixed(0)} min remaining` : duration > allowance.minutes ? `${(duration - allowance.minutes).toFixed(0)} min over allowance` : 'Allowance used'}</small>}
        <button className={isActive ? 'secondary' : 'primary'} disabled={saving || !status.punchedIn || Boolean(active && !isActive) || Boolean(record && !isActive)} onClick={() => updateBreak(isActive ? 'end' : 'start', allowance.type)}>
          {isActive ? 'End Break' : record ? 'Completed' : 'Start Break'}
        </button>
      </article>;
    })}</div>
  </section>;
}

function LeavePage({ role, leaves, reload }) {
  const [open, setOpen] = useState(false);
  const [error, setError] = useState('');
  const decide = async (id, status) => {
    setError('');
    try {
      await request(`/leaves/${id}`, { method: 'PATCH', body: JSON.stringify({ status, comment: status === 'Approved' ? 'Approved by manager' : 'Rejected by manager' }) });
      await reload();
    } catch (err) {
      setError(err.message);
    }
  };
  return <section className="card table-card">
    <div className="card-heading"><div><h3>{role === 'Manager' ? 'Pending Leave Approvals' : 'My Leave Requests'}</h3><p>Review and manage leave dates</p></div>{role !== 'Manager' && <button className="primary" onClick={() => setOpen(true)}>Apply for Leave</button>}</div>
    {error && <div className="alert error">{error}</div>}
    <div className="table-wrap"><table><thead><tr><th>Employee</th><th>Leave Type</th><th>Dates</th><th>Reason</th><th>Status</th><th>Action</th></tr></thead><tbody>
      {leaves.length === 0 && <tr><td colSpan="6" className="empty">No leave requests found</td></tr>}
      {leaves.map(l => <tr key={l.id}><td>{l.user_id}</td><td>{l.leave_type}</td><td>{l.start_date} – {l.end_date}</td><td>{l.reason}</td><td><span className={`badge ${l.status.toLowerCase()}`}>{l.status}</span></td><td>{role === 'Manager' && l.status === 'Pending' ? <div className="decision"><button className="approve" onClick={() => decide(l.id,'Approved')}><Check size={15}/>Approve</button><button className="reject" onClick={() => decide(l.id,'Rejected')}><X size={15}/>Reject</button></div> : '—'}</td></tr>)}
    </tbody></table></div>
    {open && <LeaveModal close={() => setOpen(false)} reload={reload}/>}
  </section>;
}

function LeaveModal({ close, reload, initialDate = '' }) {
  const [form, setForm] = useState({ leaveType:'Vacation', startDate:initialDate, endDate:initialDate, reason:'' });
  const [error,setError]=useState('');
  const submit=async e=>{e.preventDefault();try{await request('/leaves',{method:'POST',body:JSON.stringify(form)});close();await reload();}catch(err){setError(err.message)}};
  return <div className="modal-backdrop" onMouseDown={e => e.target === e.currentTarget && close()}>
    <form className="modal" onSubmit={submit}><div className="card-heading"><h3>Apply for Leave</h3><button type="button" className="icon-button" onClick={close}><X size={18}/></button></div>
      {error&&<div className="alert error">{error}</div>}
      <label>Leave Type<select value={form.leaveType} onChange={e=>setForm({...form,leaveType:e.target.value})}><option>Vacation</option><option>Sick</option><option>Personal</option><option>Unpaid</option></select></label>
      <div className="form-row"><label>Start Date<input type="date" value={form.startDate} onChange={e=>setForm({...form,startDate:e.target.value})} required/></label><label>End Date<input type="date" value={form.endDate} onChange={e=>setForm({...form,endDate:e.target.value})} required/></label></div>
      <label>Reason<textarea value={form.reason} onChange={e=>setForm({...form,reason:e.target.value})} required/></label>
      <div className="modal-actions"><button type="button" className="secondary" onClick={close}>Cancel</button><button className="primary">Submit Request</button></div>
    </form>
  </div>;
}

function OvertimePage({ rows, role }) {
  const [weekStart, setWeekStart] = useState(() => {
    const date = newYorkToday();
    date.setDate(date.getDate() - date.getDay());
    return date;
  });
  const weekEnd = new Date(weekStart);
  weekEnd.setDate(weekEnd.getDate() + 6);
  const key = date => `${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,'0')}-${String(date.getDate()).padStart(2,'0')}`;
  const weekRows = rows.filter(row => row.date >= key(weekStart) && row.date <= key(weekEnd));
  const weeklyOvertime = weekRows.reduce((sum, row) => sum + row.overtimeHours, 0);
  const moveWeek = amount => setWeekStart(date => {
    const next = new Date(date);
    next.setDate(next.getDate() + amount * 7);
    return next;
  });
  return <section className="card table-card"><div className="card-heading"><div><h3>Weekly Overtime</h3><p>Calculated overtime: <b>{weeklyOvertime.toFixed(2)} hours</b> · after 8 net hours per day</p></div><div className="calendar-nav"><button onClick={() => moveWeek(-1)}><ChevronLeft size={18}/></button><strong>{weekStart.toLocaleDateString('en-US',{month:'short',day:'numeric'})} – {weekEnd.toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric'})}</strong><button onClick={() => moveWeek(1)}><ChevronRight size={18}/></button></div></div>
    <div className="table-wrap"><table><thead><tr>{['HR','Admin'].includes(role) && <><th>Employee ID</th><th>Employee</th></>}<th>Date</th><th>Punch In</th><th>Punch Out</th><th>Break Time Deducted</th><th>Net Hours</th><th>Standard</th><th>Overtime</th></tr></thead><tbody>{weekRows.length===0&&<tr><td colSpan={role === 'HR' || role === 'Admin' ? 9 : 7} className="empty">No completed punches for this week</td></tr>}{weekRows.map((r,i)=><tr key={i}>{['HR','Admin'].includes(role) && <><td>{r.employeeId}</td><td>{r.employeeName}</td></>}<td>{r.date}</td><td>{r.punchIn}</td><td>{r.punchOut}</td><td>{r.breakMinutes} min</td><td>{r.netHours}h</td><td>{r.standardHours}h</td><td><b>{r.overtimeHours}h</b></td></tr>)}</tbody></table></div>
  </section>;
}

function ReportPage({ user }) {
  const [month,setMonth]=useState(new Date().getMonth()+1),[year,setYear]=useState(new Date().getFullYear());
  const download=async()=>{const res=await fetch(`${API}/reports/monthly.xlsx?year=${year}&month=${month}`,{headers:{Authorization:`Bearer ${token()}`}});if(!res.ok)return;const blob=await res.blob();const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.download=`attendance-${year}-${month}.xlsx`;a.click();URL.revokeObjectURL(url)};
  return <section className="card table-card"><div className="card-heading"><div><h3>Monthly Reports</h3><p>Summary and daily attendance workbook</p></div><div className="report-controls"><select value={month} onChange={e=>setMonth(e.target.value)}>{Array.from({length:12},(_,i)=><option key={i+1} value={i+1}>{new Date(2027,i).toLocaleString('en-US',{month:'long'})}</option>)}</select><select value={year} onChange={e=>setYear(e.target.value)}><option>2026</option><option>2027</option><option>2028</option></select><button className="primary" onClick={download}><Download size={17}/>Export Excel</button></div></div><div className="report-empty"><FileText size={42}/><h3>Download the monthly attendance workbook</h3><p>Includes Summary and Daily Attendance worksheets. Scope is restricted to {user.role.toLowerCase()} permissions.</p></div></section>;
}

function Root() {
  const [user,setUser]=useState(null);
  useEffect(()=>{if(!token())return;request('/me').then(d=>setUser(d.user)).catch(()=>localStorage.removeItem('attendanceToken'))},[]);
  if(!user)return <Login onLogin={setUser}/>;
  return <App user={user} onLogout={()=>{localStorage.removeItem('attendanceToken');setUser(null)}}/>;
}

createRoot(document.getElementById('root')).render(<Root/>);
