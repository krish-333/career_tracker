const $ = selector => document.querySelector(selector)
const stages = ['Scheduled','Attendance unconfirmed','Completed','Next round','Assignment','Background check','Offer','Rejected','Reschedule requested','Declined','Missed']
const dateFormat = new Intl.DateTimeFormat('en-CA', {timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'})
const today = () => dateFormat.format(new Date())
const browserStore = 'career-tracker-edits-v1'
let key = sessionStorage.getItem('career-tracker-key') || ''
let seed = {}
let local
try { local = JSON.parse(localStorage.getItem(browserStore) || '[]') } catch { local = [] }
let current = ''
let saving = false

function node(tag, value, className) {
  const element = document.createElement(tag)
  if (value != null) element.textContent = value
  if (className) element.className = className
  return element
}
function option(label, value = label) { return new Option(label, value) }
$('#stage').append(option('All statuses', ''), ...stages.map(stage => option(stage)))
$('#interview').elements.status.append(...stages.map(stage => option(stage)))
const pretty = date => date ? new Date(date + 'T00:00:00Z').toLocaleDateString('en-IN', {day:'numeric',month:'short',year:'numeric',timeZone:'UTC'}) : 'Date unconfirmed'
const compare = (a,b) => (b.date || '').localeCompare(a.date || '')

function records() {
  const map = new Map((seed.interviews || []).map(row => [row.id,row]))
  for (const row of [...(seed.edits || []), ...local]) {
    if (row.kind === 'outreach') continue
    const prior = map.get(row.id)
    map.set(row.id, {...prior,...row})
  }
  return [...map.values()].sort(compare)
}

function daily() {
  const days = new Map(Object.entries(seed.days || {}).map(([date, count]) => [date, Number(count)]))
  const logged = new Set()
  for (const row of [...(seed.edits || []), ...local]) {
    if (row.kind !== 'outreach' || !row.date || !row.email) continue
    const id = row.date + '|' + row.email.toLowerCase()
    if (logged.has(id) || seed.recipients?.[row.date]?.includes(row.email.toLowerCase())) continue
    logged.add(id)
    days.set(row.date, (days.get(row.date) || 0) + 1)
  }
  return [...days].sort(([a], [b]) => b.localeCompare(a))
}

function render() {
  const list = records()
  const days = daily()
  const reached = days.reduce((sum, [,n]) => sum + n, 0)
  const completed = list.filter(row => row.attendance === 'Attended').length
  const scheduled = list.filter(row => row.status === 'Scheduled' && row.date >= today()).length
  const followUps = list.filter(row => row.followUp && row.followUp <= today() && !['Rejected','Declined','Missed','Offer'].includes(row.status)).length
  $('#metrics').replaceChildren(...[['Recipient-days',reached],['Confirmed interviews',completed],['Upcoming',scheduled],['Follow-ups due',followUps]].map(([label,count]) => {
    const tile = node('article',null,'metric')
    tile.append(node('p',label),node('strong',count.toLocaleString('en-IN')))
    return tile
  }))
  const max = Math.max(1, ...days.map(([,n]) => n))
  $('#days').replaceChildren(...days.map(([date,count]) => {
    const row = node('div',null,'day')
    const track = node('div',null,'track')
    const bar = node('div',null,'bar')
    bar.style.width = (count / max * 100) + '%'
    track.append(bar)
    row.append(node('span',pretty(date)),track,node('strong',count))
    return row
  }))
  if (!days.length) $('#days').append(node('p','No outreach dates logged yet.','empty'))
  $('#coverage').textContent = (seed.coverage || 'Distinct recipients per day · India time')
  const query = $('#search').value.toLowerCase().trim()
  const stage = $('#stage').value
  const attendance = $('#attendanceFilter').value
  const shown = list.filter(row => (!stage || row.status === stage)
    && (attendance === 'all' || (row.attendance || '') === attendance)
    && [row.company,row.role,row.contact,row.feedback,row.next].join(' ').toLowerCase().includes(query))
  $('#results').textContent = shown.length + ' of ' + list.length + ' records'
  $('#rows').replaceChildren(...shown.map(row => {
    const tr = node('tr')
    const employer = node('td')
    employer.append(node('strong',row.company),node('small',row.role || row.contact || ''))
    const date = node('td')
    date.append(node('span',[pretty(row.date),row.time].filter(Boolean).join(' · ')),node('small',row.round || ''))
    const status = node('td')
    const badge = node('span',row.status,'badge')
    badge.dataset.status = row.status
    status.append(badge)
    const attendance = node('td',row.attendance || 'Unconfirmed')
    const next = node('td',row.next || '—','next')
    if (row.followUp) next.append(node('small','Follow up ' + pretty(row.followUp)))
    const actions = node('td')
    const edit = node('button','Edit')
    edit.setAttribute('aria-label','Open '+row.company+' interview')
    edit.addEventListener('click', () => editRecord(row))
    actions.append(edit)
    const sourceUrl = row.source || ''
    const sourceLabel = /^https:\/\/mail\.google\.com\//.test(sourceUrl) ? 'Gmail'
      : /^https:\/\/www\.google\.com\/calendar\/event\?/.test(sourceUrl) ? 'Calendar' : ''
    if (sourceLabel) {
      const source = node('a',sourceLabel,'source')
      source.href = row.source
      source.target = '_blank'
      source.rel = 'noreferrer'
      actions.append(source)
    }
    tr.append(employer,date,status,attendance,next,actions)
    return tr
  }))
  $('#empty').hidden = !!shown.length
  $('#connection').textContent = seed.live ? 'Google Sheets connected · Gmail history imported' : seed.interviews ? 'Gmail history loaded · New entries saved in this browser' : 'Unlock your Gmail history or log new entries in this browser.'
  $('#storage').textContent = seed.live ? 'Updates saved to Google Sheets' : 'Updates saved on this device'
  $('#unlock').hidden = !!seed.interviews
  $('#lock').hidden = !seed.interviews
  $('#changeKey').hidden = !seed.interviews
  $('#sheet').hidden = !seed.sheetUrl
  if (seed.sheetUrl) $('#sheet').href = seed.sheetUrl
  $('#contacts').replaceChildren(...(seed.contacts || []).map(contact => option([contact.name,contact.company].filter(Boolean).join(' · '),contact.email)))
}
function editRecord(row = {}) {
  current = row.id || ''
  const form = $('#interview')
  form.reset()
  for (const field of form.elements) {
    if (field.name && row[field.name] != null) field.value = row[field.name]
  }
  $('#editorTitle').textContent = row.id ? 'Interview details' : 'Add interview'
  form.querySelector('.form-status').textContent = ''
  $('#editor').showModal()
}
async function request(method, accessKey, payload) {
  const result = await fetch('/api/tracker', {
    method, headers:{authorization:'Bearer ' + accessKey, 'content-type':'application/json'},
    ...(payload ? {body:JSON.stringify(payload)} : {})
  })
  const data = await result.json()
  if (!result.ok) throw Error(data.error || 'The tracker is unavailable.')
  return data
}
async function unlock(accessKey) {
  const data = await request('GET', accessKey)
  seed = data
  key = accessKey
  sessionStorage.setItem('career-tracker-key', accessKey)
  render()
}
async function save(form, record) {
  if (saving) return
  saving = true
  const status = form.querySelector('.form-status')
  const button = form.querySelector('button.primary')
  button.disabled = true
  status.textContent = 'Saving…'
  try {
    if (seed.live) {
      const response = await request('POST',key,{record})
      seed.edits = [...(seed.edits || []),response.record]
      const remaining = local.filter(row => row.id !== record.id)
      localStorage.setItem(browserStore,JSON.stringify(remaining))
      local = remaining
    } else {
      const updated = [...local.filter(row => row.id !== record.id),record]
      localStorage.setItem(browserStore,JSON.stringify(updated))
      local = updated
    }
    form.closest('dialog').close()
    render()
  } catch(error) {
    status.textContent = error.message
  } finally {
    button.disabled = false
    saving = false
  }
}
$('#add').onclick = () => editRecord()
$('#search').oninput = render
$('#stage').onchange = render
$('#attendanceFilter').onchange = render
function openAccess(editing) {
  const form = $('#accessForm')
  form.reset()
  form.querySelector('.form-status').textContent = ''
  $('#accessTitle').textContent = editing ? 'Edit saved access key' : 'Unlock Gmail history'
  $('#accessSubmit').textContent = editing ? 'Verify and save' : 'Unlock'
  $('#keyHelp').hidden = !editing
  $('#access').showModal()
}
$('#unlock').onclick = () => openAccess(false)
$('#changeKey').onclick = () => openAccess(true)
$('#lock').onclick = () => { seed = {}; key = ''; sessionStorage.removeItem('career-tracker-key'); render() }
$('#log').onclick = () => {
  const form = $('#outreachForm')
  form.reset()
  form.elements.date.value = today()
  form.querySelector('.form-status').textContent = ''
  $('#outreach').showModal()
}
document.querySelectorAll('[data-close]').forEach(button => {
  button.onclick = () => button.closest('dialog').close()
})
$('#interview').onsubmit = event => {
  event.preventDefault()
  const fields = Object.fromEntries(new FormData(event.currentTarget))
  save(event.currentTarget, {...fields,id:current || crypto.randomUUID()})
}
$('#outreachForm').onsubmit = event => {
  event.preventDefault()
  const fields = Object.fromEntries(new FormData(event.currentTarget))
  save(event.currentTarget,{...fields,id:crypto.randomUUID(),kind:'outreach'})
}
$('#accessForm').onsubmit = async event => {
  event.preventDefault()
  const form = event.currentTarget
  const status = form.querySelector('.form-status')
  status.textContent = 'Loading…'
  try { await unlock(form.elements.key.value.trim()); status.textContent = ''; $('#access').close() }
  catch(error) { status.textContent = error.message }
}
render()
if (key) unlock(key).catch(error => { $('#connection').textContent = error.message })
