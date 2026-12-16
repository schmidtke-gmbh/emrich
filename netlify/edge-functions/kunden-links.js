// Netlify Edge Function für die beiden bestehenden Kunden-Websites.
// Die bisherigen statischen HTML-Dateien und Bilder bleiben als Ausfallschutz im Projekt.
export const config = { path: ['/bio', '/bio/', '/links', '/links/', '/bio/_klick', '/links/_klick'] }
const zentral = 'https://link.schmidtke-gmbh.de'
const kunden = new Map([
  ['andre-alesi.de', { slug: 'alesi', pfad: '/bio', einstieg: 'bio' }],
  ['emrich-gesundheitspraxis.de', { slug: 'emrich', pfad: '/links', einstieg: 'links' }],
])
const basis = {
  'Cache-Control': 'private, no-store, max-age=0',
  'CDN-Cache-Control': 'no-store',
  'X-Robots-Tag': 'noindex, nofollow',
  'X-Frame-Options': 'DENY',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
}

function kopf(request, url) {
  const h = new Headers()
  for (const name of ['user-agent','sec-purpose','purpose','x-purpose','sec-fetch-dest','x-lasttest']) {
    const wert = request.headers.get(name)
    if (wert) h.set(name,wert)
  }
  try {
    const ref = new URL(request.headers.get('referer'))
    if (/^https?:$/.test(ref.protocol) && ref.hostname !== url.hostname) h.set('referer',ref.origin + '/')
  } catch { /* Kein externer Verweis. */ }
  return h
}

// Für direkte Ziele (z. B. das E-Mail-Symbol) gibt es keine /go/-Weiterleitung.
// Nur die zur Seite gehörenden Klickdaten übernehmen. Keine Zugangsdaten oder Freitextformulare.
async function klick(request, url, slug) {
  const leer = new Response(null, {status:204, headers:basis})
  if (request.method !== 'POST' || request.headers.get('origin') !== url.origin ||
      !request.headers.get('content-type')?.startsWith('application/json') ||
      !/^[1-9]\d{0,3}$/.test(request.headers.get('content-length') ?? '')) return leer
  try {
    const { seite, v, art, eintrag, ziel, titel } = await request.json()
    if (seite !== slug || !/^[A-Za-z0-9]{8}$/.test(v) || !['link','sozial'].includes(art)) return leer
    if (art === 'link' && !/^[A-Za-z0-9]{8}$/.test(eintrag)) return leer
    const daten = { seite, v, art, eintrag: art === 'link' ? eintrag : null }
    if (art === 'sozial') {
      if (!/^(mailto|tel|sms|whatsapp):/i.test(ziel)) return leer
      daten.titel = String(titel ?? '').slice(0,120)
      daten.ziel = String(ziel).slice(0,1024)
    }
    const h = kopf(request, url)
    h.set('content-type','application/json')
    await fetch(zentral + '/api/klick', { method:'POST', headers:h, body:JSON.stringify(daten), redirect:'error', signal:AbortSignal.timeout(2500) })
  } catch { /* Das Öffnen eines direkten Ziels hängt nicht von der Statistik ab. */ }
  return leer
}

export default async function kundenLinks(request, context) {
  const url = new URL(request.url)
  const kunde = kunden.get(url.hostname.replace(/^www\./,''))
  const pfad = url.pathname.replace(/\/$/,'')
  if (!kunde) return context.next()
  if (pfad === kunde.pfad + '/_klick') return klick(request, url, kunde.slug)
  if (pfad !== kunde.pfad) return context.next()
  const head = request.method === 'HEAD'
  if (!head && request.method !== 'GET') return new Response(null,{status:405,headers:{Allow:'GET, HEAD'}})

  const ziel = new URL('/' + kunde.slug + '/' + kunde.einstieg, zentral)
  for (const name of ['s','utm_source','utm_content']) {
    const wert = url.searchParams.get(name)
    if (wert && /^(?:ig|instagram|youtube|yt|facebook|fb|tiktok|whatsapp|qr|email|newsletter|linkedin|bio|story)$/i.test(wert)) {
      ziel.searchParams.set(name,wert.toLowerCase())
    }
  }
  try {
    const r = await fetch(ziel, {method:request.method,headers:kopf(request,url),redirect:'manual',signal:AbortSignal.timeout(4500)})
    const csp = r.headers.get('content-security-policy')
    if (r.ok && csp && r.headers.get('content-type')?.includes('text/html')) {
      const headers = {...basis,'Content-Type':'text/html; charset=utf-8','Content-Security-Policy':csp}
      return new Response(head ? null : await r.text(), { headers })
    }
    // Eine bewusst abgeschaltete oder gesperrte Linkseite niemals mit veralteten Links ersetzen.
    if (r.status < 500) {
      const status = r.status >= 400 ? r.status : 502
      return new Response(head ? null : 'Diese Seite ist derzeit nicht verfügbar.', { status, headers:basis })
    }
  } catch { /* Bei einem Ausfall bleibt die bisherige statische Seite nutzbar. */ }
  const statisch = await context.next()
  const headers = new Headers(statisch.headers)
  for (const [name, wert] of Object.entries(basis)) headers.set(name,wert)
  headers.set('X-Linkansicht','Ersatz')
  return new Response(head ? null : statisch.body, { status:statisch.status, headers })
}
