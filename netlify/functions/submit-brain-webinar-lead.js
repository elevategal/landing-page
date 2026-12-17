// Registration for the "brain for Claude" webinar (22.12.2026) -> Airtable + Meta CAPI (Lead).
// Copy of submit-webinar-lead.js, pointed at the new table, with niche and consent proof fields.
// The Airtable token stays here on the server (env AIRTABLE_API_TOKEN); the page never sees it.
const crypto = require('crypto');

const TABLE_ID = 'tbl3AkRjMciJEOVJA';   // new webinar table, base appQuVbOLawaGAM7N
const PIXEL_ID = '1265390459065125';

const NICHES = ['טיפוח ויופי', 'בריאות ותוספים', 'תינוקות וילדים', 'שינה', 'כאב וארגונומיה',
                'ספורט וכושר', 'בעלי חיים', 'ניקיון', 'אחר'];

const hashSha256 = (val) => {
  if (!val) return undefined;
  return crypto.createHash('sha256').update(val.trim().toLowerCase()).digest('hex');
};
const clip = (v, n = 500) => (typeof v === 'string' ? v.trim().slice(0, n) : '');

const sendCapiLead = async ({ email, phone, name, eventId, eventSourceUrl, clientIp, clientUserAgent, fbp, fbc, testEventCode }) => {
  const FB_TOKEN = process.env.FB_CAPI_TOKEN;
  if (!FB_TOKEN) return { skipped: true, reason: 'No FB_CAPI_TOKEN configured' };

  const userData = {};
  if (email) {
    userData.em = [hashSha256(email)];
    userData.external_id = [hashSha256(email)];
  }
  if (phone) userData.ph = [hashSha256(phone.replace(/[\-\s\+\(\)]/g, ''))];
  if (name) {
    const parts = name.trim().split(' ');
    userData.fn = [hashSha256(parts[0])];
    if (parts.length > 1) userData.ln = [hashSha256(parts[parts.length - 1])];
  }
  userData.country = [hashSha256('il')];
  if (clientIp) userData.client_ip_address = clientIp;
  if (clientUserAgent) userData.client_user_agent = clientUserAgent;
  if (fbp) userData.fbp = fbp;
  if (fbc) userData.fbc = fbc;

  const payload = {
    data: [{
      event_name: 'Lead',
      event_time: Math.floor(Date.now() / 1000),
      event_id: eventId,
      event_source_url: eventSourceUrl,
      action_source: 'website',
      user_data: userData
    }]
  };
  if (testEventCode) payload.test_event_code = testEventCode;

  const response = await fetch(
    `https://graph.facebook.com/v18.0/${PIXEL_ID}/events?access_token=${FB_TOKEN}`,
    { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) }
  );
  return await response.json();
};

exports.handler = async (event) => {
  const headers = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Content-Type': 'application/json'
  };
  if (event.httpMethod === 'OPTIONS') return { statusCode: 200, headers, body: '' };
  if (event.httpMethod !== 'POST') return { statusCode: 405, headers, body: JSON.stringify({ error: 'Method Not Allowed' }) };

  try {
    const body = JSON.parse(event.body || '{}');
    const name = clip(body.name, 120);
    const phone = clip(body.phone, 30);
    const email = clip(body.email, 200).toLowerCase();
    const niche = NICHES.includes(body.niche) ? body.niche : '';
    const consent = body.consent === true;

    if (name.length < 2) return { statusCode: 400, headers, body: JSON.stringify({ error: 'Invalid name' }) };
    if (phone.replace(/[\-\s\+\(\)]/g, '').length < 9) return { statusCode: 400, headers, body: JSON.stringify({ error: 'Invalid phone' }) };
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { statusCode: 400, headers, body: JSON.stringify({ error: 'Invalid email' }) };
    if (!niche) return { statusCode: 400, headers, body: JSON.stringify({ error: 'Invalid niche' }) };

    const AIRTABLE_TOKEN = process.env.AIRTABLE_API_TOKEN;
    const BASE_ID = process.env.AIRTABLE_WEBINAR_BASE_ID;
    if (!AIRTABLE_TOKEN || !BASE_ID) {
      return { statusCode: 500, headers, body: JSON.stringify({ error: 'Airtable env vars not configured' }) };
    }

    const clientIp = (event.headers['cf-connecting-ip']
                    || event.headers['x-nf-client-connection-ip']
                    || event.headers['x-forwarded-for'] || '').split(',')[0].trim();
    const clientUserAgent = event.headers['user-agent'] || '';
    const eventSourceUrl = clip(body.eventSourceUrl, 1000);

    const fields = {
      'Name': name,
      'Phone number': phone,
      'Email': email,
      'תחום': niche,
      'אישר דיוור': consent,
      'UTM Source': clip(body.utmSource, 200),
      'UTM Medium': clip(body.utmMedium, 200),
      'UTM Campaign': clip(body.utmCampaign, 200),
      'UTM Content': clip(body.utmContent, 200),
      'UTM Term': clip(body.utmTerm, 200),
      'FBP': clip(body.fbp, 200),
      'FBC': clip(body.fbc, 300),
      'Client IP': clientIp,
      'User Agent': clientUserAgent.slice(0, 1000),
      'Event Source URL': eventSourceUrl
    };
    // Proof of marketing consent (anti-spam law): server time + the exact wording the person ticked.
    if (consent) {
      fields['זמן אישור דיוור'] = new Date().toISOString();
      fields['נוסח אישור דיוור'] = clip(body.consentText, 1000);
    }

    const response = await fetch(`https://api.airtable.com/v0/${BASE_ID}/${TABLE_ID}`, {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${AIRTABLE_TOKEN}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ records: [{ fields }], typecast: true })
    });
    const result = await response.json();

    if (result.error) {
      console.error('Airtable error:', JSON.stringify(result.error));
      return { statusCode: 500, headers, body: JSON.stringify({ error: result.error.message || result.error.type }) };
    }
    if (!result.records || !result.records.length) {
      console.error('Airtable unexpected response:', JSON.stringify(result));
      return { statusCode: 500, headers, body: JSON.stringify({ error: 'Unexpected response from database' }) };
    }

    let capiResult = null;
    try {
      capiResult = await sendCapiLead({
        email, phone, name, eventId: clip(body.eventId, 100), eventSourceUrl,
        clientIp, clientUserAgent, fbp: clip(body.fbp, 200), fbc: clip(body.fbc, 300),
        testEventCode: clip(body.testEventCode, 50)
      });
    } catch (capiErr) {
      console.error('CAPI Lead error:', capiErr.message);
      capiResult = { error: capiErr.message };
    }

    return { statusCode: 200, headers, body: JSON.stringify({ success: true, id: result.records[0].id, capi: capiResult }) };
  } catch (error) {
    console.error('Server error:', error.message);
    return { statusCode: 500, headers, body: JSON.stringify({ error: 'Server error' }) };
  }
};
