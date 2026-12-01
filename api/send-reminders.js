// Vercel Serverless Function — run on a schedule (see vercel.json) to email anyone
// whose reserved show is starting within REMINDER_LEAD_MINUTES.
//
// Deliberately dependency-free (plain fetch to Supabase's REST API and to Resend),
// so this project doesn't need a package.json/build step for the rest of the site.
//
// Required environment variables (set these in the Vercel project, never in code):
//   SUPABASE_URL               e.g. https://mrliqqlmhzjshkdfzbwo.supabase.co
//   SUPABASE_SERVICE_ROLE_KEY  Project Settings -> API -> service_role key (NOT the public key)
//   RESEND_API_KEY             Resend dashboard -> API Keys
//   REMINDER_FROM_EMAIL        e.g. "Holiday Lites on the Hoan <reminders@yourdomain.com>"
//                              (must be on a domain verified in Resend)
// Optional:
//   REMINDER_LEAD_MINUTES      default 15
//   CRON_SECRET                if set, requests must send "Authorization: Bearer <value>"
//                              (Vercel adds this automatically for its own Cron calls once
//                              CRON_SECRET is set as a project env var)

module.exports = async (req, res) => {
  const SUPABASE_URL = process.env.SUPABASE_URL;
  const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const RESEND_KEY = process.env.RESEND_API_KEY;
  const FROM_EMAIL = process.env.REMINDER_FROM_EMAIL;
  const LEAD_MINUTES = Number(process.env.REMINDER_LEAD_MINUTES || 15);
  const CRON_SECRET = process.env.CRON_SECRET;

  if (CRON_SECRET) {
    const auth = req.headers['authorization'] || '';
    if (auth !== `Bearer ${CRON_SECRET}`) return res.status(401).json({ error: 'Unauthorized' });
  }
  if (!SUPABASE_URL || !SERVICE_KEY || !RESEND_KEY || !FROM_EMAIL) {
    return res.status(500).json({ error: 'Missing required environment variables (SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, RESEND_API_KEY, REMINDER_FROM_EMAIL)' });
  }

  // "now" in Chicago, as a date + minutes-since-midnight (matches the site's own clock)
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Chicago', hour12: false,
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
  }).formatToParts(new Date()).reduce((o, p) => { o[p.type] = p.value; return o; }, {});
  const today = `${parts.year}-${parts.month}-${parts.day}`;
  const nowMinutes = (+parts.hour) * 60 + (+parts.minute);

  // Pull today's un-reminded bookings via Supabase's REST API (PostgREST), using the
  // service_role key so RLS (which blocks anon reads) doesn't apply here.
  const qs = new URLSearchParams({
    select: 'id,name,email,show_date,show_time',
    show_date: `eq.${today}`,
    reminder_sent: 'eq.false',
  });
  const bookingsRes = await fetch(`${SUPABASE_URL}/rest/v1/bookings?${qs}`, {
    headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}` },
  });
  if (!bookingsRes.ok) return res.status(502).json({ error: 'Supabase query failed', detail: await bookingsRes.text() });
  const bookings = await bookingsRes.json();

  const due = bookings.filter((b) => {
    const [h, m] = b.show_time.split(':').map(Number);
    const mins = h * 60 + m;
    return mins >= nowMinutes && mins <= nowMinutes + LEAD_MINUTES;
  });

  const results = [];
  for (const b of due) {
    const timeLabel = fmtClock(b.show_time);
    try {
      const sendRes = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: { Authorization: `Bearer ${RESEND_KEY}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          from: FROM_EMAIL,
          to: b.email,
          subject: `Your show starts soon — ${timeLabel} tonight`,
          html: `<p>Hi ${escapeHtml(b.name)},</p>
<p>Your reserved <b>Holiday Lites on the Hoan</b> show starts at <b>${timeLabel}</b> tonight.
Open the listen-along page now so the music is ready when the bridge lights up.</p>
<p>See you on the bridge! 🌉</p>`,
        }),
      });
      if (!sendRes.ok) throw new Error(await sendRes.text());

      await fetch(`${SUPABASE_URL}/rest/v1/bookings?id=eq.${b.id}`, {
        method: 'PATCH',
        headers: {
          apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`,
          'Content-Type': 'application/json', Prefer: 'return=minimal',
        },
        body: JSON.stringify({ reminder_sent: true }),
      });
      results.push({ id: b.id, ok: true });
    } catch (e) {
      results.push({ id: b.id, ok: false, error: String(e) });
    }
  }

  res.status(200).json({ checked: bookings.length, due: due.length, sent: results.filter((r) => r.ok).length, results });
};

function fmtClock(hhmm) {
  const [h, m] = hhmm.split(':').map(Number);
  const ap = h >= 12 ? 'PM' : 'AM';
  let hh = h % 12; if (hh === 0) hh = 12;
  return `${hh}:${String(m).padStart(2, '0')} ${ap}`;
}
function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
