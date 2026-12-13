/* Browsertest van de gedeelde werkwijze (drie apothekers + coördinator) tegen de
   nagebootste Supabase. Gebruik: node tests/e2e/gedeeld.js  (vereist Playwright). */
'use strict';
const {chromium} = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path');
const REPO = path.resolve(__dirname, '../..');
const VERVANG = {'/vendor/supabase.js': 'tests/e2e/nep-supabase.js', '/js/config.js': 'tests/e2e/nep-config.js'};
const TYPES = {'.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.json': 'application/json'};
let geslaagd = 0, mislukt = 0;
const ok = (c, m) => { c ? geslaagd++ : mislukt++; console.log((c ? '  ✓ ' : '  ✗ ') + m); };

const srv = http.createServer((q, r) => {
  let p = decodeURIComponent(q.url.split('?')[0]); if (p.endsWith('/')) p += 'index.html';
  const f = path.join(REPO, VERVANG[p] || p);
  if (!fs.existsSync(f)) { r.statusCode = 404; return r.end(); }
  r.setHeader('content-type', TYPES[path.extname(f)] || 'application/octet-stream'); r.end(fs.readFileSync(f));
}).listen(0);
const BASIS = () => `http://127.0.0.1:${srv.address().port}/`;

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({viewport: {width: 1440, height: 900}, acceptDownloads: true});
  const fouten = [];
  // modus 'lijst' = alle tekorten onder elkaar (de meeste controles hieronder), 'stap' = één tekort per scherm
  async function tab(email, modus = 'lijst') {
    const p = await ctx.newPage();
    await p.addInitScript(m => localStorage.setItem('lt:modus', JSON.stringify(m)), modus);
    p.on('pageerror', e => fouten.push(e.message));
    p.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) fouten.push(m.text()); });
    if (email) await p.addInitScript(e => sessionStorage.setItem('nep-sessie', e), email);
    await p.goto(BASIS());
    return p;
  }
  // panel vullen
  const beheer = await tab(null);
  await beheer.evaluate(() => localStorage.setItem('nep-db', JSON.stringify({panel: [
    {email: 'jan@test.nl', naam: 'Jan Test', beoordelaar: true, coordinator: false},
    {email: 'femke@test.nl', naam: 'Femke Test', beoordelaar: true, coordinator: false},
    {email: 'arnout@test.nl', naam: 'Arnout Test', beoordelaar: true, coordinator: true}], oordelen: [], voorstellen: [], besluiten: [], coordinatie: []})));

  console.log('Inloggen');
  await beheer.reload(); await beheer.waitForSelector('#frmLogin');
  await beheer.fill('#inEmail', 'Jan@Test.nl'); await beheer.click('#frmLogin button');
  await beheer.waitForSelector('#loginMelding .melding');
  const links = await beheer.evaluate(() => JSON.parse(localStorage.getItem('nep-links')));
  ok(links[0].email === 'jan@test.nl' && links[0].redirect === BASIS(), 'inloglink aangevraagd (e-mail in kleine letters, juist terugkeeradres)');
  ok(await beheer.isVisible('#inCode') && (await beheer.textContent('#loginMelding')).includes('paar minuten'), 'na het aanvragen: codeveld en melding dat de mail even kan duren');
  await beheer.reload(); await beheer.waitForSelector('#inCode');
  ok((await beheer.textContent('#loginMelding')).includes('jan@test.nl'), 'na herladen kan de code nog worden ingevuld');
  await beheer.fill('#inCode', '12ab'); await beheer.click('#frmCode button');
  ok((await beheer.textContent('#codeMelding')).includes('cijfers'), 'code met letters: uitleg, geen aanvraag');
  await beheer.fill('#inCode', '654321'); await beheer.click('#frmCode button');
  await beheer.waitForSelector('#codeMelding .melding.fout');
  ok((await beheer.textContent('#codeMelding')).includes('klopt niet of is verlopen'), 'verkeerde code: duidelijke melding');
  await beheer.fill('#inCode', '123 456'); await beheer.click('#frmCode button');
  await beheer.waitForSelector('.kaart');
  ok((await beheer.textContent('#kopRechts')).includes('Jan Test') && !(await beheer.evaluate(() => localStorage.getItem('lt:inlog'))), 'juiste code (ook met spatie): ingelogd als Jan');
  await beheer.click('#btnUit'); await beheer.waitForSelector('#frmLogin');
  ok(true, 'na uitloggen weer het e-mailveld (geen oud codeveld)');
  await beheer.fill('#inEmail', 'femke@test.nl'); await beheer.click('#frmLogin button'); await beheer.waitForSelector('#inCode');
  await beheer.click('#btnAnderAdres'); await beheer.waitForSelector('#frmLogin');
  ok(!(await beheer.evaluate(() => localStorage.getItem('lt:inlog'))), '"Ander e-mailadres" gaat terug naar het e-mailveld');
  await beheer.fill('#inEmail', 'Femke@Test.nl'); await beheer.click('#btnHebCode'); await beheer.waitForSelector('#inCode');
  ok((await beheer.textContent('#loginMelding')).includes('femke@test.nl') && (await beheer.evaluate(() => JSON.parse(localStorage.getItem('nep-links')).length)) === 2, '"Ik heb al een inlogcode": codeveld zonder nieuwe mail');
  await beheer.click('#btnAnderAdres');
  const viaLink = await ctx.newPage(); viaLink.on('pageerror', e => fouten.push(e.message));
  await viaLink.goto(BASIS() + '?inlog=hash-femke@test.nl'); await viaLink.waitForSelector('#btnLinkInloggen');
  ok(!(await viaLink.evaluate(() => sessionStorage.getItem('nep-sessie'))) && !(await viaLink.evaluate(() => JSON.parse(localStorage.getItem('nep-links'))[1].gebruikt)), 'knop uit de mail: nog niet ingelogd en inlogbewijs niet opgemaakt tot er geklikt wordt (mailscanner)');
  await viaLink.click('#btnLinkInloggen'); await viaLink.waitForSelector('.kaart');
  ok((await viaLink.textContent('#kopRechts')).includes('Femke Test') && !viaLink.url().includes('inlog='), 'na de klik: ingelogd als Femke, inlogbewijs uit de adresbalk');
  await viaLink.goto(BASIS() + '?inlog=hash-femke@test.nl'); await viaLink.click('#btnLinkInloggen');
  await viaLink.waitForSelector('#linkMelding .melding.fout');
  ok((await viaLink.textContent('#linkMelding')).includes('verlopen of al gebruikt'), 'dezelfde link nog eens: melding dat hij al gebruikt is');
  await viaLink.click('#btnLinkVerder'); await viaLink.waitForSelector('.kaart');
  ok(true, 'en "Naar het inlogscherm" gaat verder (Femke was al ingelogd)');
  await viaLink.close();
  // database onbereikbaar (gepauzeerd project): geen inlogscherm, maar een duidelijke melding
  const weg = await ctx.newPage();
  await weg.addInitScript(() => sessionStorage.setItem('nep-onbereikbaar', '1'));
  await weg.goto(BASIS()); await weg.waitForSelector('.melding.fout');
  ok((await weg.textContent('main')).includes('niet bereikbaar') && !(await weg.$('#frmLogin')), 'database onbereikbaar: melding "niet bereikbaar" in plaats van het inlogscherm');
  await weg.close();
  const vreemd = await tab('vreemde@test.nl'); await vreemd.waitForSelector('.melding.fout');
  ok((await vreemd.textContent('main')).includes('staat (nog) niet op de panellijst'), 'iemand buiten het panel krijgt een duidelijke melding');

  console.log('Jan en Femke beoordelen los van elkaar');
  const bron = JSON.parse(fs.readFileSync(path.join(REPO, 'data/bron.json'), 'utf8'));
  const k = bron.tekorten.flatMap(t => t.keys); // regels in volgorde van de kaarten
  const alInOA = key => /^al gepubliceerd/i.test(bron.regels.find(r => r.key === key).niveau.trim());
  const N = bron.regels.filter(r => !alInOA(r.key)).length; // te beoordelen regels (wat al in OA staat, beoordeelt het panel niet)
  const jan = await tab('jan@test.nl'); await jan.waitForSelector('.kaart');
  ok((await jan.textContent('#kopRechts')).includes('Jan Test') && !(await jan.textContent('#kopRechts')).includes('Coördineren'), 'Jan ziet zijn naam, geen coördinatorknop');
  const geef = async (p, key, o, t) => { await p.click(`.regel[data-key="${key}"] button[data-o=${o}]`); if (t) await p.fill(`.regel[data-key="${key}"] textarea`, t); };
  for (const key of k.slice(0, 5)) await geef(jan, key, 'akkoord');
  await geef(jan, k[5], 'niet', 'sterkte past niet');
  await jan.waitForFunction(() => document.querySelector('#opslagStatus').textContent.includes('Opgeslagen'), null, {timeout: 5000});
  const tk = bron.tekorten[0].prk;
  await jan.click(`.kaart[data-tekort="${tk}"] [data-actie=nieuwVoorstel]`);
  await jan.fill(`.vs-form[data-form="${tk}"] .vs-zoek`, 'estradiol');
  await jan.waitForSelector(`.vs-form[data-form="${tk}"] .zr`);
  await jan.click(`.vs-form[data-form="${tk}"] .zr >> nth=0`);
  await jan.selectOption(`.vs-form[data-form="${tk}"] .vs-cat`, 'AndereFormuleringNietUitwisselbaar');
  await jan.click(`.vs-form[data-form="${tk}"] [data-actie=bewaarVoorstel]`);
  await jan.waitForFunction(() => window.LT.WERK.voorstellen.length === 1);
  ok(true, 'Jan: 6 oordelen en 1 voorstel opgeslagen');

  const femke = await tab('femke@test.nl'); await femke.waitForSelector('.kaart');
  ok((await femke.textContent('#vgTekst')).startsWith(`0 van ${N}`), 'Femke ziet niets van Jan (blind)');
  const kOA = k.find(alInOA), oaRegel = `.regel.in-oa[data-oa="${kOA}"]`;
  ok(N < bron.regels.length && (await femke.textContent(oaRegel)).includes('Staat al in OA') && !(await femke.$(`${oaRegel} button[data-o]`)) && !(await femke.$(`.regel[data-key="${kOA}"]`)),
    'regel die al in OA staat: zichtbaar ter informatie, zonder oordeelknoppen, telt niet mee');
  for (const key of k.slice(0, 3)) await geef(femke, key, 'akkoord');
  await geef(femke, k[3], 'niet', 'liever niet');
  await geef(femke, k[4], 'bespreken');
  await femke.waitForFunction(() => document.querySelector('#opslagStatus').textContent.includes('Opgeslagen'));
  await femke.click(`.kaart[data-tekort="${tk}"] [data-actie=nieuwVoorstel]`);
  await femke.fill(`.vs-form[data-form="${tk}"] .vs-zoek`, 'estradiol');
  await femke.waitForSelector(`.vs-form[data-form="${tk}"] .zr`);
  await femke.click(`.vs-form[data-form="${tk}"] .zr >> nth=0`);
  await femke.selectOption(`.vs-form[data-form="${tk}"] .vs-cat`, 'AndereFormuleringNietUitwisselbaar');
  await femke.click(`.vs-form[data-form="${tk}"] [data-actie=bewaarVoorstel]`);
  await femke.waitForFunction(() => window.LT.WERK.voorstellen.length === 1);

  console.log('Coördinator ziet de uitkomst direct');
  const arnout = await tab('arnout@test.nl'); await arnout.waitForSelector('.kaart');
  ok((await arnout.textContent('#kopRechts')).includes('Coördineren'), 'Arnout (beoordelaar én coördinator) kan wisselen');
  await arnout.click('.wissel button[data-view=coordineren]'); await arnout.waitForSelector('.slots .slot');
  const slots = await arnout.textContent('#slots');
  ok(slots.includes('Jan Test') && slots.includes(`6 van ${N}`) && slots.includes(`5 van ${N}`) && slots.includes(`0 van ${N}`), 'voortgang per apotheker zichtbaar');
  ok(await arnout.evaluate(key => window.LT.U().regels.find(y => y.r.key === key).eind === 'inoa', kOA) && (await arnout.textContent('#slots')).includes(`${N} te beoordelen`),
    'coördinator: regel die al in OA staat heeft status "Staat al in OA", niet Onvolledig');
  const tegels = await arnout.$$eval('#slots .slot', els => els.map(e => ({tekst: e.textContent, achter: e.classList.contains('achter'), mail: (e.querySelector('a[href^="mailto:"]') || {}).href || ''})));
  const tegel = naam => tegels.find(t => t.tekst.includes(naam));
  ok(tegel('Arnout Test').achter && tegel('Arnout Test').tekst.includes('verst achter') && !tegel('Jan Test').achter && !tegel('Femke Test').achter, 'paneltegels: wie het verst achterloopt is gemarkeerd');
  const janMail = decodeURIComponent(tegel('Jan Test').mail);
  ok(janMail.startsWith('mailto:jan@test.nl?') && janMail.includes(`nog ${N - 6} open`) && janMail.includes('Hoi Jan') && tegel('Femke Test').mail && !tegel('Arnout Test').mail, 'paneltegels: kant-en-klare herinneringsmail (niet aan jezelf)');
  const cons = async () => arnout.evaluate(ks => { const u = window.LT.U(); return ks.map(x => u.regels.find(y => y.r.key === x)); }, k.slice(0, 6));
  let c = await cons();
  ok(c[0].cons === 'akkoord' && c[1].cons === 'akkoord' && c[2].cons === 'akkoord', 'Jan + Femke akkoord → Akkoord');
  ok(c[3].cons === 'bespreken' && c[4].cons === 'bespreken' && c[5].cons === 'onvolledig', 'oneens → Bespreken; één oordeel → Onvolledig');
  const v = await arnout.evaluate(() => window.LT.U().voorstellen);
  ok(v.length === 1 && v[0].soort === 'gezamenlijk', 'zelfde voorstel van Jan en Femke → gezamenlijk voorstel');

  // live: Femke past iets aan, coördinator ziet het zonder herladen
  await geef(femke, k[5], 'niet', 'eens met Jan');
  await arnout.waitForFunction(key => window.LT.U().regels.find(y => y.r.key === key).cons === 'afgewezen', k[5], {timeout: 8000});
  ok(true, 'live bijgewerkt: Femke sluit zich aan bij Jan → Afgewezen, zonder herladen');

  // Arnout als derde stem
  await arnout.click('.wissel button[data-view=beoordelen]'); await arnout.waitForSelector('.kaart');
  ok((await arnout.textContent('#vgTekst')).startsWith(`0 van ${N}`), 'Arnout ziet als beoordelaar alleen zijn eigen werk');
  await geef(arnout, k[3], 'akkoord'); await geef(arnout, k[4], 'akkoord');
  await arnout.waitForFunction(() => document.querySelector('#opslagStatus').textContent.includes('Opgeslagen'));
  await arnout.click('.wissel button[data-view=coordineren]'); await arnout.waitForSelector('.slots .slot');
  c = await cons();
  ok(c[3].cons === 'akkoord' && c[3].tegenstem, 'Jan akkoord, Femke niet, Arnout akkoord → Akkoord (met afwijkend oordeel)');
  ok(c[4].cons === 'akkoord', 'Jan akkoord, Femke bespreken, Arnout akkoord → Akkoord');

  // eindbesluit na overleg op een open bespreekpunt
  await geef(femke, k[6], 'akkoord'); await geef(jan, k[6], 'niet', 'twijfel');
  await arnout.waitForFunction(key => window.LT.U().regels.find(y => y.r.key === key).cons === 'bespreken', k[6], {timeout: 8000});
  await arnout.click('#ctabs button[data-tab=bespreken]');
  await arnout.waitForSelector(`.bs-rij[data-key="${k[6]}"]`);
  await arnout.fill(`.bs-rij[data-key="${k[6]}"] .notitie`, 'overleg 12-10');
  await arnout.click(`.bs-rij[data-key="${k[6]}"] button[data-b=akkoord]`);
  await arnout.waitForFunction(key => (JSON.parse(localStorage.getItem('nep-db')).besluiten.find(b => b.sleutel === key) || {}).besluit === 'akkoord', k[6]);
  ok(true, 'eindbesluit na overleg opgeslagen in de database');
  const besluitIn = key => (JSON.parse(localStorage.getItem('nep-db')).besluiten.find(b => b.sleutel === key) || {}).besluit;
  await arnout.click(`.bs-rij[data-key="${k[6]}"] button[data-b=wis]`);
  await arnout.waitForFunction(`(${besluitIn})(${JSON.stringify(k[6])}) !== 'akkoord'`);
  ok(!(await arnout.$(`.bs-rij[data-key="${k[6]}"] button[data-b=wis]`)) && await arnout.inputValue(`.bs-rij[data-key="${k[6]}"] .notitie`) === 'overleg 12-10', 'Besluit wissen: besluit weg, notitie blijft, knop verdwijnt');
  await arnout.click(`.bs-rij[data-key="${k[6]}"] button[data-b=akkoord]`);
  await arnout.waitForFunction(`(${besluitIn})(${JSON.stringify(k[6])}) === 'akkoord'`);
  const voorstelGk = `${tk}|${v[0].prk}`;
  await arnout.click('#ctabs button[data-tab=voorstellen]');
  ok(await arnout.$eval(`.bs-rij[data-gk="${voorstelGk}"] .vb-cat`, s => s.value === 'AndereFormuleringNietUitwisselbaar' && s.selectedOptions[0].textContent === 'Andere formulering, niet uitwisselbaar'), 'categorie bij voorstellen in gewone taal (code blijft de waarde)');
  await arnout.click(`.bs-rij[data-gk="${voorstelGk}"] button[data-b=akkoord]`);
  await arnout.waitForFunction(gk => (JSON.parse(localStorage.getItem('nep-db')).besluiten.find(b => b.sleutel === gk) || {}).besluit === 'akkoord', voorstelGk);
  ok(true, 'gezamenlijk voorstel aangenomen');

  // laadbestand
  await arnout.click('#ctabs button[data-tab=export]');
  const [bk] = await Promise.all([arnout.waitForEvent('download'), arnout.click('#btnBackup2')]);
  ok(bk.suggestedFilename().startsWith('Levertekorten_backup_') && (await arnout.textContent('#toasts')).includes('extra kopie'), 'Back-up: uitleg in Export en melding na downloaden');
  await arnout.click('#btnCsv'); await arnout.waitForSelector('#modal .venster');
  const [d] = await Promise.all([arnout.waitForEvent('download'), arnout.click('#modal .acties button.primair')]);
  const csvPad = path.join(require('os').tmpdir(), d.suggestedFilename()); await d.saveAs(csvPad);
  const buf = fs.readFileSync(csvPad), txt = buf.toString('utf8');
  ok(buf[0] !== 0xEF && !/[^\r]\n/.test(txt) && txt.endsWith('\r\n'), 'CSV: geen BOM, CRLF');
  const regels = txt.split('\r\n').filter(Boolean).slice(1).map(l => l.split(';'));
  const paren = new Set(regels.map(f => f[0] + '|' + f[2]));
  const verwacht = [k[0], k[1], k[2], k[3], k[4], k[6], `${tk}|${v[0].prk}`];
  ok(verwacht.every(x => paren.has(x)) && !paren.has(k[5]) && regels.length === verwacht.length, `CSV bevat precies de ${verwacht.length} akkoord-regels (incl. besluit en voorstel)`);
  ok((await arnout.textContent('#cinhoud')).includes('Laad eerst de gepubliceerde lijst') && !(await arnout.$('#btnVolledig')), 'zonder gepubliceerde lijst: waarschuwing voor dubbele regels, geen volledige lijst');

  // gepubliceerde lijst laden: OA voegt toe, dus het laadbestand bevat alleen de nieuwe regels
  const pubPad = path.join(require('os').tmpdir(), 'alternatieve-prk-regels-test.csv');
  const pubRegel = key => `${key.split('|')[0]};OUD TEKORT;${key.split('|')[1]};OUD ALTERNATIEF;AndereDosering`;
  fs.writeFileSync(pubPad, ['AdviesPrk;AdviesPrkNaam;AlternatiefPrk;AlternatiefPrkNaam;Categorie', pubRegel(k[0]), pubRegel(k[5]), '1;A;2;B;AndereStof', ''].join('\r\n'));
  const [kies] = await Promise.all([arnout.waitForEvent('filechooser'), arnout.click('#btnLaadPub')]);
  await kies.setFiles(pubPad);
  await arnout.waitForFunction(() => (window.LT.C.coordinatie.gepubliceerd || {}).rijen);
  await arnout.click('#ctabs button[data-tab=export]'); await arnout.waitForSelector('#btnVolledig');
  const leesCsv = async knop => {
    await arnout.click(knop); await arnout.waitForSelector('#modal .venster');
    const [dl] = await Promise.all([arnout.waitForEvent('download'), arnout.click('#modal .acties button.primair')]);
    const pad = path.join(require('os').tmpdir(), dl.suggestedFilename()); await dl.saveAs(pad);
    return {naam: dl.suggestedFilename(), regels: fs.readFileSync(pad, 'utf8').split('\r\n').filter(Boolean).slice(1)};
  };
  const laad = await leesCsv('#btnCsv'), laadParen = laad.regels.map(l => l.split(';')).map(f => f[0] + '|' + f[2]);
  ok(laad.naam.startsWith('alternatieve-prk-regels-2') && laad.regels.length === verwacht.length - 1 && !laadParen.includes(k[0]) && !laadParen.includes('1|2'),
    'laadbestand met gepubliceerde lijst: alleen nieuwe regels (wat OA al heeft, gaat er niet nog eens in)');
  const vol = await leesCsv('#btnVolledig');
  ok(vol.naam.startsWith('alternatieve-prk-regels-volledig-') && vol.regels.length === 3 + verwacht.length - 1 && vol.regels.includes(pubRegel(k[0])) && vol.regels.includes(pubRegel(k[5])),
    'volledige lijst: gepubliceerd + nieuw, bestaande regels letterlijk (ook de nu afgewezen regel)');
  ok((await arnout.textContent('#cinhoud')).includes('blijven in OA staan') && !(await arnout.$('#btnTeVerwijderen')) && !(await arnout.$('#chkVerwijder')),
    'afgewezen gepubliceerde regel: melding dat hij in OA blijft staan (OA kan niets verwijderen), geen verwijderknop of vinkje');
  const [lg] = await Promise.all([arnout.waitForEvent('download'), arnout.click('#btnLog')]);
  const XLSX = require(path.join(REPO, 'vendor/xlsx.full.min.js')), lgPad = path.join(require('os').tmpdir(), lg.suggestedFilename()); await lg.saveAs(lgPad);
  const wb = XLSX.read(fs.readFileSync(lgPad)), logRegels = XLSX.utils.sheet_to_json(wb.Sheets.Consensus);
  const inLaad = key => (logRegels.find(r => r.PRK + '|' + r['PRK alternatief'] === key) || {})['In laadbestand'];
  ok(wb.SheetNames.includes('Volledige lijst') && XLSX.utils.sheet_to_json(wb.Sheets.Laadbestand).length === laad.regels.length && inLaad(k[0]) === 'al gepubliceerd' && inLaad(k[1]) === 'ja' && inLaad(k[5]) === 'al gepubliceerd',
    'logboek: tabbladen Laadbestand (alleen nieuw) en Volledige lijst; "In laadbestand" zegt ja of al gepubliceerd');
  await arnout.click('#ctabs button[data-tab=opzoeken]'); await arnout.waitForSelector('#zkInvoer');
  await arnout.fill('#zkInvoer', k[0].split('|')[0]);
  ok((await arnout.textContent('#zkUit')).includes('Tekort in de huidige lijst') && (await arnout.textContent('#zkUit')).includes('In OA: 1 advies'),
    'Opzoeken op PRK: tekort in de lijst met de stand, en het advies dat al in OA staat');
  await arnout.fill('#zkInvoer', 'qqqzzzonbekend');
  ok((await arnout.textContent('#zkUit')).includes('komt niet voor in de huidige lijst en niet in de gepubliceerde lijst'), 'Opzoeken: duidelijke melding als niets gevonden');
  await arnout.click('#ctabs button[data-tab=export]'); await arnout.waitForSelector('#btnPubWeg');
  await arnout.click('#btnPubWeg'); await arnout.click('#modal .acties button.gevaar, #modal .acties button.primair');
  await arnout.waitForFunction(() => !window.LT.C.coordinatie.gepubliceerd);

  // Femke kan geen besluiten zien of maken
  const femkeBesluiten = await femke.evaluate(async () => (await Opslag.besluiten(LT.BRON.vingerafdruk)));
  ok(!Object.keys(femkeBesluiten.regels).length, 'Femke ziet geen besluiten');
  let geweigerd = false; try { await femke.evaluate(async () => Opslag.zetBesluit(LT.BRON.vingerafdruk, 'regel', 'x|y', {b: 'akkoord'})); } catch (e) { geweigerd = true; }
  ok(geweigerd, 'Femke kan geen besluit vastleggen');

  console.log('Zonder verbinding');
  await jan.evaluate(() => localStorage.setItem('nep-offline', '1'));
  await geef(jan, k[7], 'akkoord');
  await jan.waitForFunction(() => document.querySelector('#opslagStatus').textContent.includes('nog niet opgeslagen'), null, {timeout: 5000});
  ok(true, 'zonder verbinding: melding "nog niet opgeslagen"');
  await jan.evaluate(() => localStorage.removeItem('nep-offline'));
  await jan.waitForFunction(() => document.querySelector('#opslagStatus').textContent.includes('Opgeslagen'), null, {timeout: 15000});
  ok(await jan.evaluate(key => JSON.parse(localStorage.getItem('nep-db')).oordelen.some(o => o.email === 'jan@test.nl' && o.sleutel === key), k[7]), 'na herstel automatisch alsnog opgeslagen');

  console.log('Herladen en uitloggen');
  await jan.reload(); await jan.waitForSelector('.kaart');
  ok((await jan.textContent('#vgTekst')).startsWith(`8 van ${N}`) && await jan.evaluate(() => LT.WERK.voorstellen.length === 1), 'Jan: na herladen alles terug uit de database');
  ok((await jan.inputValue(`.regel[data-key="${k[5]}"] textarea`)) === 'sterkte past niet', 'toelichting bewaard');
  await jan.click('#btnUit'); await jan.waitForSelector('#frmLogin');
  ok(true, 'uitloggen brengt terug naar het inlogscherm');

  console.log('Stap voor stap (standaardweergave)');
  const tekorten = bron.tekorten, open = t => t.keys.some(x => !k.slice(0, 7).includes(x));
  const stap = await tab('femke@test.nl', 'stap'); await stap.waitForSelector('.stap');
  const huidig = () => stap.getAttribute('.stap', 'data-tekort');
  const eersteOpen = tekorten.findIndex(open);
  ok((await stap.$$('.stap')).length === 1 && await huidig() === tekorten[eersteOpen].prk, 'opent op het eerste tekort met open regels, één tekort per scherm');
  ok(await stap.isVisible('.uitleg'), 'uitleg "Zo werkt het" bij de eerste keer');
  await stap.click('[data-actie=uitlegWeg]');
  ok(!(await stap.$('.uitleg')), 'uitleg verdwijnt na "Begrepen"');
  ok((await stap.textContent('#btnVolgende')).includes('Overslaan'), 'knop heet "Overslaan" zolang er nog iets open is');
  const openKeys = tekorten[eersteOpen].keys.filter(x => !k.slice(0, 7).includes(x));
  for (const key of openKeys) await geef(stap, key, 'akkoord');
  ok((await stap.textContent('#btnVolgende')) === 'Volgende tekort', 'alles beoordeeld: knop wordt "Volgende tekort"');
  const r0 = `.regel[data-key="${openKeys[0]}"]`;
  ok(!(await stap.isVisible(`${r0} textarea`)) && await stap.isVisible(`${r0} .toel-knop`), 'bij akkoord: toelichting achter een knop');
  await stap.click(`${r0} .toel-knop`);
  ok(await stap.isVisible(`${r0} textarea`), 'toelichting opent na een klik');
  await geef(stap, openKeys[1], 'niet');
  ok(await stap.isVisible(`.regel[data-key="${openKeys[1]}"] textarea`), 'bij niet akkoord staat de toelichting direct open');
  await stap.click('#btnVolgende');
  const volgende = tekorten.findIndex((t, i) => i > eersteOpen && open(t));
  ok(await huidig() === tekorten[volgende].prk, 'Volgende springt naar het volgende tekort met open regels');
  await stap.click('[data-actie=stapVorige]');
  ok(await huidig() === tekorten[volgende - 1].prk, 'Vorige gaat één tekort terug');
  await stap.waitForFunction(() => document.querySelector('#opslagStatus').textContent.includes('Opgeslagen'));
  ok(await stap.evaluate(ks => ks.every(x => JSON.parse(localStorage.getItem('nep-db')).oordelen.some(o => o.email === 'femke@test.nl' && o.sleutel === x && o.oordeel)), openKeys), 'oordelen uit de stapweergave staan in de database');
  ok(!(await stap.isVisible('#btnExpJson')), 'back-up en Excel zitten in het menu "Meer"');
  await stap.click('.meer-menu summary');
  ok(await stap.isVisible('#btnExpJson'), 'menu "Meer" opent');
  await stap.click('.stap-tekort h2');
  ok(!(await stap.isVisible('#btnExpJson')), 'menu sluit bij een klik ernaast');
  await stap.click('[data-actie=naarLijst]'); await stap.waitForSelector('#tabs');
  ok((await stap.$$('.kaart')).length > 1, '"Lijst van alle tekorten" toont de lijstweergave');
  await stap.click('[data-actie=naarStap]'); await stap.waitForSelector('.stap');
  ok(true, 'en terug naar stap voor stap');

  await arnout.screenshot({path: path.join(require('os').tmpdir(), 'lt_coord.png')});
  ok(!fouten.length, 'geen fouten in de browser' + (fouten.length ? ': ' + fouten.join(' | ') : ''));
  console.log(`\nGedeelde werkwijze: ${geslaagd} geslaagd, ${mislukt} mislukt`);
  await browser.close(); srv.close();
  process.exit(mislukt ? 1 : 0);
})().catch(e => { console.error(e); srv.close(); process.exit(2); });
