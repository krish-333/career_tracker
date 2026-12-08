import { gunzipSync } from 'node:zlib'
import { createSign, randomUUID } from 'node:crypto'
import { get, list, put } from '@vercel/blob'

const google = 'https://sheets.googleapis.com/v4/spreadsheets/'
const account = process.env.TRACKER_GOOGLE_SERVICE_ACCOUNT
const spreadsheet = process.env.TRACKER_SHEET_ID
const journal = "'Tracker Updates'!A:A"
const tabs = () => (process.env.TRACKER_CONTACT_TABS || '').split(',').map(tab => tab.trim()).filter(Boolean)
const googleReady = Boolean(account && spreadsheet)
const blobReady = Boolean(process.env.BLOB_READ_WRITE_TOKEN)
const journalPrefix = 'interview-edits/'

async function readBlobEdits() {
  const entries = []
  let cursor
  do {
    const page = await list({prefix:journalPrefix, cursor, limit:1000})
    entries.push(...page.blobs)
    cursor = page.hasMore ? page.cursor : undefined
  } while (cursor)

  // Fetch only the latest saved edit for each record.
  const latest = new Map()
  for (const blob of entries.sort((a,b) => a.pathname.localeCompare(b.pathname))) {
    latest.set(blob.pathname.split('/')[1], blob)
  }
  const edits = []
  const blobs = [...latest.values()]
  for (let start = 0; start < blobs.length; start += 12) {
    const batch = await Promise.all(blobs.slice(start, start + 12).map(async blob => {
      const file = await get(blob.pathname, {access:'private', useCache:false})
      if (!file || file.statusCode !== 200) throw new Error('Could not read a saved edit')
      return new Response(file.stream).json()
    }))
    edits.push(...batch)
  }
  return edits
}

function mergeImports(seed, incoming) {
  const interviews = new Map((seed.interviews || []).map(row => [row.id,row]))
  for (const row of incoming.interviews || []) {
    interviews.set(row.id, {...interviews.get(row.id), ...row})
  }
  const recipients = {...(seed.recipients || {})}
  const days = {...(seed.days || {})}
  for (const [date, addresses] of Object.entries(incoming.recipients || {})) {
    recipients[date] = [...new Set([...(recipients[date] || []), ...addresses])]
    days[date] = recipients[date].length
  }
  return {...seed, interviews:[...interviews.values()], recipients, days}
}
let cachedToken

async function token() {
  const now = Math.floor(Date.now() / 1000)
  if (cachedToken?.expires > now + 60) return cachedToken.value
  const key = JSON.parse(account)
  const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url')
  const endpoint = 'https://oauth2.googleapis.com/token'
  const claim = encode({alg:'RS256',typ:'JWT'}) + '.' + encode({
    iss:key.client_email, scope:'https://www.googleapis.com/auth/spreadsheets',
    aud:endpoint, iat:now, exp:now + 3600
  })
  const signature = createSign('RSA-SHA256').update(claim).sign(key.private_key, 'base64url')
  const response = await fetch(endpoint, {
    method:'POST', body:new URLSearchParams({
      grant_type:'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion:claim + '.' + signature
    })
  })
  if (!response.ok) throw new Error('Google authorization failed')
  const result = await response.json()
  cachedToken = {value:result.access_token, expires:now + result.expires_in}
  return cachedToken.value
}

async function sheets(path, options = {}) {
  const response = await fetch(google + encodeURIComponent(spreadsheet) + path, {
    ...options, headers:{authorization:'Bearer ' + await token(), 'content-type':'application/json'}
  })
  if (!response.ok) throw new Error('Sheets request failed (' + response.status + ')')
  return response.json()
}

function parseRecords(rows) {
  return rows.flatMap(([cell]) => {
    try { return [JSON.parse(cell)] } catch { return [] }
  })
}

function parseContacts(tables) {
  const contacts = new Map()
  const emailPattern = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi
  for (const table of tables) {
    const [headers = [], ...rows] = table.values || []
    const column = pattern => headers.findIndex(header => pattern.test(String(header)))
    const company = column(/company|organi[sz]ation|employer|firm/i)
    const name = column(/name|contact person|^contact$/i)
    const emailColumn = column(/e.?mail/i)
    for (const row of rows) {
      const source = emailColumn >= 0 ? row[emailColumn] : row.join(' ')
      for (const email of String(source || '').match(emailPattern) || []) {
        contacts.set(email.toLowerCase(), {email, company:row[company] || '', name:row[name] || ''})
      }
    }
  }
  return [...contacts.values()]
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'private, no-store')
  // The project must enforce Vercel Authentication on every deployment URL.
  if (process.env.VERCEL !== '1') {
    return res.status(503).json({error:'The tracker requires its protected Vercel deployment.'})
  }
  try {
    if (req.method === 'GET') {
      const packed = process.env.TRACKER_SEED_GZIP
      const raw = packed ? gunzipSync(Buffer.from(packed, 'base64')).toString('utf8') : process.env.TRACKER_SEED
      const incoming = JSON.parse(process.env.TRACKER_GMAIL_UPDATES || '{}')
      const seed = mergeImports(JSON.parse(raw || '{}'), incoming)
      const blobEdits = blobReady ? await readBlobEdits() : []
      if (!googleReady) return res.json({...seed, live:blobReady, edits:blobEdits})
      const ranges = [journal, ...tabs().map(tab => "'" + tab.replaceAll("'", "''") + "'!A:Z")]
      const query = new URLSearchParams(ranges.map(range => ['ranges', range]))
      const {valueRanges = []} = await sheets('/values:batchGet?' + query)
      const [events, ...contacts] = valueRanges
      return res.json({...seed, live:true, edits:[...parseRecords(events?.values || []), ...blobEdits], contacts:parseContacts(contacts)})
    }
    if (req.method !== 'POST') {
      res.setHeader('Allow', 'GET, POST')
      return res.status(405).json({error:'Unsupported method.'})
    }
    if (req.headers.origin !== 'https://' + req.headers.host) {
      return res.status(403).json({error:'Open the tracker to save changes.'})
    }
    if (!googleReady && !blobReady) return res.status(503).json({error:'Online storage is unavailable.'})
    const {record} = req.body || {}
    if (!record || Array.isArray(record) || !/^[a-zA-Z0-9_-]{1,100}$/.test(record.id || '')) {
      return res.status(400).json({error:'Invalid interview record.'})
    }
    const fields = ['email','attendance','company','role','date','time','round','status','contact','feedback','next','followUp','source']
    const clean = Object.fromEntries(fields.map(field => [field, String(record[field] ?? '').trim()]))
    const outreach = record.kind === 'outreach'
    if (!['','Attended','Did not attend'].includes(clean.attendance)) {
      return res.status(400).json({error:'Choose a valid attendance status.'})
    }
    if (outreach ? !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean.email) || !/^\d{4}-\d{2}-\d{2}$/.test(clean.date)
      : !clean.company || !clean.status || fields.some(field => clean[field].length > 3000)) {
      return res.status(400).json({error:'Enter a company and status. Keep each field under 3,000 characters.'})
    }
    clean.id = record.id
    if (outreach) clean.kind = 'outreach'
    const cell = JSON.stringify(clean)
    if (cell.length > 40000) return res.status(400).json({error:'This record is too large.'})
    if (blobReady) {
      const pathname = journalPrefix + clean.id + '/' + new Date().toISOString() + '-' + randomUUID() + '.json'
      await put(pathname, cell, {access:'private', addRandomSuffix:false, contentType:'application/json'})
    } else {
      await sheets('/values/' + encodeURIComponent(journal) + ':append?valueInputOption=RAW&insertDataOption=INSERT_ROWS', {
        method:'POST', body:JSON.stringify({values:[[cell]]})
      })
    }
    return res.json({record:clean})
  } catch {
    return res.status(502).json({error:'The data service could not be reached. Your entry is still open so you can retry.'})
  }
}
