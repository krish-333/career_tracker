import { classify, dateAfter, outreachKey } from './workflow.js'
const $ = selector => document.querySelector(selector)
const stages = ['Scheduled','Attendance unconfirmed','Completed','Next round','Assignment','Background check','Offer','Rejected','Reschedule requested','Declined','Missed']
const dateFormat = new Intl.DateTimeFormat('en-CA', {timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'})
const today = () => dateFormat.format(new Date())
const browserStore = 'career-tracker-edits-v1'
sessionStorage.removeItem('career-tracker-key')
let seed = {}
let local
try { local = JSON.parse(localStorage.getItem(browserStore) || '[]') } catch { local = [] }
if (!Array.isArray(local)) local = []
let current = ''
let saving = false
let loadError = ''
const views = ['overview', 'interviews', 'outreach']
let view = 'overview'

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
    const id = outreachKey(row.date, row.email)
    if (logged.has(id) || seed.recipients?.[row.date]?.some(email => outreachKey(row.date, email) === id)) continue
    logged.add(id)
    days.set(row.date, (days.get(row.date) || 0) + 1)
  }
  return [...days].sort(([a], [b]) => b.localeCompare(a))
}

function render() {
  const list = records()
  const days = daily()
  const date = today()
  const upcoming = list.filter(row => classify(row, date) === 'upcoming').sort((a,b) => (a.date + (a.time || '')).localeCompare(b.date + (b.time || '')))
  const followups = list.filter(row => ['due','followup','review'].includes(classify(row, date)))
    .sort((a,b) => (a.followUp || a.date || date).localeCompare(b.followUp || b.date || date))
  const completed = list.filter(row => row.attendance === 'Attended').length
  const scheduled = upcoming.length
  const followUps = followups.filter(row => classify(row, date) === 'due').length
  const reached = days.filter(([day]) => day >= dateAfter(date, -6) && day <= date).reduce((sum, [,n]) => sum + n, 0)
  actionList('#upcoming', upcoming, 'No upcoming interviews on record.')
  actionList('#followups', followups, 'No follow-ups or interview updates to review.')
  const period = Number($('#period').value)
  const visibleDays = period ? days.filter(([day]) => day >= dateAfter(date, 1 - period) && day <= date) : days
  $('#metrics').replaceChildren(...[['Outreach · last 7 days',reached],['Interviews attended',completed],['Upcoming',scheduled],['Follow-ups due',followUps]].map(([label,count]) => {
    const tile = node('article',null,'metric')
    tile.append(node('p',label),node('strong',count.toLocaleString('en-IN')))
    return tile
  }))
  const max = Math.max(1, ...visibleDays.map(([,n]) => n))
  $('#days').replaceChildren(...visibleDays.map(([date,count]) => {
    const row = node('div',null,'day')
    const track = node('div',null,'track')
    const bar = node('div',null,'bar')
    bar.style.width = (count / max * 100) + '%'
    track.append(bar)
    row.append(node('span',pretty(date)),track,node('strong',count))
    return row
  }))
  if (!visibleDays.length) $('#days').append(node('p','No outreach logged in this period.','empty'))
  $('#coverage').textContent = (seed.coverage || 'Distinct recipients per day · India time')
  const query = $('#search').value.toLowerCase().trim()
  const month = $('#month').value
  const months = [...new Set(list.map(row => row.date?.slice(0, 7)).filter(Boolean))].sort().reverse()
  $('#month').replaceChildren(option('All months', ''), ...months.map(value => option(pretty(value + '-01').replace(/^1 /, ''), value)))
  $('#month').value = months.includes(month) ? month : ''
  const stage = $('#stage').value
  const attendance = $('#attendanceFilter').value
  const shown = list.filter(row => (!month || row.date?.startsWith(month)) && (!stage || row.status === stage)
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
  $('#connection').textContent = loadError || (seed.live ? 'Saved online' : seed.loaded ? 'Edits saved on this device' : 'Loading your tracker…')
  $('#storage').textContent = seed.live ? 'Online storage' : local.length ? 'Device-only edits' : ''
  $('#sheet').hidden = !seed.sheetUrl
  if (seed.sheetUrl) $('#sheet').href = seed.sheetUrl
  $('#contacts').replaceChildren(...(seed.contacts || []).map(contact => option([contact.name,contact.company].filter(Boolean).join(' · '),contact.email)))
}
function actionList(selector, rows, empty) {
  const container = $(selector)
  container.replaceChildren()
  if (!rows.length) container.append(node('p', empty, 'empty'))
  for (const row of rows) {
    const item = node('div', null, 'action-item')
    const details = node('div')
    const reason = classify(row, today())
    const label = {due:'Follow-up due', followup:'Consider following up', review:'Confirm attendance or reschedule', upcoming:'Scheduled'}[reason]
    details.append(node('strong', row.company), node('small', [row.role, label, pretty(reason === 'due' ? row.followUp : row.date)].filter(Boolean).join(' · ')))
    const button = node('button', 'Review')
    button.onclick = () => editRecord(row)
    item.append(details, button)
    container.append(item)
  }
}

function showView() {
  const destination = location.hash.slice(1)
  view = views.includes(destination) ? destination : 'overview'
  const titles = {overview:'Career overview', interviews:'Interviews', outreach:'Outreach'}
  $('#viewTitle').textContent = titles[view]
  $('#overview').hidden = view !== 'overview'
  $('#metrics').hidden = view !== 'overview'
  $('#interviewsView').hidden = view !== 'interviews'
  $('#outreachView').hidden = view !== 'outreach'
  document.querySelectorAll('[data-view]').forEach(button => {
    if (button.dataset.view === view) button.setAttribute('aria-current', 'page')
    else button.removeAttribute('aria-current')
  })
  render()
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
async function request(method, payload) {
  const result = await fetch('/api/tracker', {
    method, headers:{'content-type':'application/json'},
    ...(payload ? {body:JSON.stringify(payload)} : {})
  })
  const data = await result.json().catch(() => ({}))
  if (!result.ok) throw Error(data.error || 'The tracker is unavailable.')
  return data
}
async function loadHistory() {
  seed = {...await request('GET'), loaded:true}
  loadError = ''
  render()
  if (!seed.live || !local.length) return

  const remote = new Map((seed.edits || []).map(row => [row.id, row]))
  for (const row of [...local]) {
    if (!Object.entries(row).every(([key, value]) => remote.get(row.id)?.[key] === String(value).trim())) {
      const response = await request('POST', {record:row})
      seed.edits = [...(seed.edits || []),response.record]
    }
    const remaining = local.filter(edit => edit.id !== row.id)
    localStorage.setItem(browserStore, JSON.stringify(remaining))
    local = remaining
  }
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
      const response = await request('POST',{record})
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
    $('#notice').hidden = false
    $('#notice').textContent = seed.live ? 'Saved online.' : 'Saved on this device.'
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
$('#month').onchange = render
$('#period').onchange = render
window.addEventListener('hashchange', showView)
document.querySelectorAll('[data-view]').forEach(button => { button.onclick = () => { location.hash = button.dataset.view } })
$('#attendanceFilter').onchange = render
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
  const key = outreachKey(fields.date, fields.email)
  const exists = [...(seed.edits || []), ...local].some(row => row.kind === 'outreach' && outreachKey(row.date, row.email) === key)
    || seed.recipients?.[fields.date]?.some(email => outreachKey(fields.date, email) === key)
  if (exists) {
    event.currentTarget.querySelector('.form-status').textContent = 'This recipient is already logged for that date.'
    return
  }
  save(event.currentTarget,{...fields,email:fields.email.trim().toLowerCase(),id:crypto.randomUUID(),kind:'outreach'})
}
showView()
loadHistory().catch(error => { loadError = error.message; render() })
