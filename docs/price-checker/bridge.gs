/**
 * Coco Local price checker: the link between cocolocal.co.uk/chats-price-checker and the pricing sheet.
 *
 * Paste this into Extensions > Apps Script of "Coco Local - Deliveroo prices, first draft (14 Dec 2026) + competitors 18 Dec",
 * fill in the two folder ids below, run setup() once, then Deploy > New deployment > Web app
 * (Execute as: Me, Who has access: Anyone). Full steps: docs/price-checker.md.
 *
 * What it can do, and nothing else:
 *  v6 (21 Dec evening): adds the "remove" action (Remove item / Put back on the website).
 *  - read the "Top 200", "Other live items" and "New items (21 Dec)" tabs (new items: only rows ticked "On price checker") (values, the yellow/orange colour of the final price, notes)
 *  - when you press Approve on the website: write that one price into column O of that one row (yellow, like
 *    your own prices), note the old price on the cell, fill "Approved price" / "Approved on", and log it
 *  - undo your last approval of a row, putting the old price and colour back
 *  - read the newest "Coco Local - Price checker data" sheet (photos, barcodes, nearby shop prices)
 *  - return a packshot photo, only from the product photo folder
 * Every call needs the secret token made by setup(). Without it the script answers "locked" and shows nothing.
 * It never touches Deliveroo.
 */

const PHOTO_FOLDER_ID = 'PASTE_PHOTO_FOLDER_ID';   // "Coco Local Deliveroo product photos" (files named "<barcode> - <name>.jpg")
const DATA_FOLDER_ID = 'PASTE_MAIN_FOLDER_ID';     // the Coco Local folder that holds "Coco Local - Price checker data (...)"

const PC = {
  tabs: ['Top 200', 'Other live items', 'New items (21 Dec)'],
  onCheckerHeader: 'On price checker',   // tick box: only ticked rows show on the website (tabs that have this column)
  approvedTickHeader: 'Approved',        // tick box: ticked when you approve on the website, cleared on undo
  removedHeader: 'Removed from checker', // tick box on tabs without "On price checker": ticked when you press Remove on the website
  newItemsCsvId: 'PASTE_NEW_ITEMS_CSV_ID',    // used once by buildNewItemsTab()
  headerRow: 4,
  firstRow: 5,
  col: { num: 1, product: 2, cost: 3, costFrom: 4, vat: 5, shop: 6, shopMargin: 7, marginAtShop: 8, keepPrice: 9,
         sainsburys: 10, coop: 11, londis: 12, premier: 13, onNow: 14, final: 15, finalMargin: 16, note: 17 },
  approvedPriceHeader: 'Approved price',
  approvedOnHeader: 'Approved on',
  recommendedHeader: 'Recommended price',
  whyHeader: 'Why recommended',
  offerHeader: 'Offer',
  logTab: 'Price checker log',
  logHeaders: ['When', 'Tab', '#', 'Product', 'Action', 'Price before', 'Price after', 'Colour before', 'Note',
               'Approved price before', 'Approved on before'],
  dataPrefix: 'Coco Local - Price checker data',
  yours: '#fff3a3',   // the yellow your own prices already use
  minPrice: 0.05,
  maxPrice: 500,
};

/** Run once from the editor. Makes the secret token and shows it in the execution log. */
function setup() {
  const props = PropertiesService.getScriptProperties();
  let token = props.getProperty('TOKEN');
  if (!token) {
    token = (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '');
    props.setProperty('TOKEN', token);
  }
  props.deleteProperty('OPEN');   // setup() always means: use the key
  // Touch the services once so Google asks for permission now, not on the first website call.
  DriveApp.getFolderById(PHOTO_FOLDER_ID).getName();
  DriveApp.getFolderById(DATA_FOLDER_ID).getName();
  props.setProperty('SHEET_ID', SpreadsheetApp.getActive().getId());   // web-app calls have no active sheet
  SpreadsheetApp.getActive().getName();
  Logger.log('PRICE_SHEET_TOKEN (copy into Vercel, keep it private): ' + token);
}

/** The pricing sheet. A web app has no "active" spreadsheet, so setup() stores its id. */
function sheet_() {
  const id = PropertiesService.getScriptProperties().getProperty('SHEET_ID');
  return id ? SpreadsheetApp.openById(id) : SpreadsheetApp.getActive();
}

/** Run from the editor to switch the website link off at once (old token stops working). Run setup() for a new one. */
function revokeToken() {
  const props = PropertiesService.getScriptProperties();
  props.deleteProperty('TOKEN');
  props.deleteProperty('OPEN');
  Logger.log('Link switched off. The website can no longer read or write this sheet.');
}

/** Run from the editor to drop the key (Chat's choice, 20 Dec): the web app's private /exec address becomes
 *  the only lock, so anyone holding that address can read and change the sheet. revokeToken() switches it off. */
function openWithoutKey() {
  const props = PropertiesService.getScriptProperties();
  props.setProperty('SHEET_ID', SpreadsheetApp.getActive().getId());
  props.deleteProperty('TOKEN');
  props.setProperty('OPEN', 'yes');
  Logger.log('Key removed. The website can read and write this sheet with the web app address alone.');
}

function doGet() { return json_({ ok: false, error: 'locked' }); }

function doPost(e) {
  let body;
  try { body = JSON.parse((e && e.postData && e.postData.contents) || '{}'); } catch (err) { return json_({ ok: false, error: 'bad_request' }); }
  const props = PropertiesService.getScriptProperties();
  const open = props.getProperty('OPEN') === 'yes';
  const token = props.getProperty('TOKEN');
  if (!body || (!open && (!token || typeof body.token !== 'string' || !same_(body.token, token)))) return json_({ ok: false, error: 'locked' });
  try {
    switch (body.action) {
      case 'list': return json_(list_());
      case 'approve': return json_(withLock_(function () { return approve_(body); }));
      case 'undo': return json_(withLock_(function () { return undo_(body); }));
      case 'offer': return json_(withLock_(function () { return offer_(body); }));
      case 'remove': return json_(withLock_(function () { return remove_(body); }));
      case 'recommend': return json_(withLock_(function () { return recommend_(body); }));
      case 'photo': return json_(photo_(body));
      default: return json_({ ok: false, error: 'bad_action' });
    }
  } catch (err) {
    return json_({ ok: false, error: 'script_error', message: String(err && err.message || err).slice(0, 300) });
  }
}

// ---------- read ----------

function list_() {
  const ss = sheet_();
  const rows = [];
  PC.tabs.forEach(function (tabName) {
    const sh = ss.getSheetByName(tabName);
    if (!sh) return;
    const last = sh.getLastRow();
    if (last < PC.firstRow) return;
    const n = last - PC.firstRow + 1;
    const ap = approvalCols_(sh, false);
    const offerCol = findHeader_(sh, PC.offerHeader);
    const onCol = findHeader_(sh, PC.onCheckerHeader), tickCol = findHeader_(sh, PC.approvedTickHeader);
    const remCol = findHeader_(sh, PC.removedHeader);
    const width = Math.max(PC.col.note, ap ? Math.max(ap.price, ap.on) : PC.col.note, offerCol, onCol, tickCol, remCol);
    const vals = sh.getRange(PC.firstRow, 1, n, width).getValues();
    const bg = sh.getRange(PC.firstRow, PC.col.final, n, 1).getBackgrounds();
    const notes = sh.getRange(PC.firstRow, PC.col.onNow, n, 2).getNotes();
    const formulas = sh.getRange(PC.firstRow, PC.col.final, n, 1).getFormulas();
    for (let i = 0; i < n; i++) {
      const v = vals[i];
      if (!v[PC.col.product - 1] || num_(v[PC.col.num - 1]) === null) continue;
      // Not ticked "On price checker", or ticked "Removed from checker": sent as removed, so the website can list it under Removed and put it back.
      const removed = Boolean((onCol && v[onCol - 1] !== true) || (remCol && v[remCol - 1] === true));
      const ticked = tickCol ? v[tickCol - 1] === true : false;
      rows.push({
        tab: tabName,
        row: PC.firstRow + i,
        num: num_(v[PC.col.num - 1]),
        product: String(v[PC.col.product - 1]).trim(),
        cost: num_(v[PC.col.cost - 1]),
        costFrom: str_(v[PC.col.costFrom - 1]),
        vat: num_(v[PC.col.vat - 1]),
        shop: num_(v[PC.col.shop - 1]),
        shopMargin: num_(v[PC.col.shopMargin - 1]),
        marginAtShop: num_(v[PC.col.marginAtShop - 1]),
        keepPrice: num_(v[PC.col.keepPrice - 1]),
        sheetCompetitors: {
          sainsburys: num_(v[PC.col.sainsburys - 1]), coop: num_(v[PC.col.coop - 1]),
          londis: num_(v[PC.col.londis - 1]), premier: num_(v[PC.col.premier - 1])
        },
        onNow: num_(v[PC.col.onNow - 1]),
        onNowNote: notes[i][0] || '',
        final: num_(v[PC.col.final - 1]),
        finalColour: String(bg[i][0] || '').toLowerCase(),
        finalNote: notes[i][1] || '',
        finalIsFormula: Boolean(formulas[i][0]),
        finalMargin: num_(v[PC.col.finalMargin - 1]),
        draftNote: str_(v[PC.col.note - 1]),
        approvedPrice: ap && num_(v[ap.price - 1]) !== null ? num_(v[ap.price - 1]) : (ticked ? num_(v[PC.col.final - 1]) : null),
        approvedOn: ap ? iso_(v[ap.on - 1]) : null,
        offer: offerCol ? str_(v[offerCol - 1]).trim() : '',
        removed: removed
      });
    }
  });
  const top = ss.getSheetByName(PC.tabs[0]);
  const file = DriveApp.getFileById(ss.getId());
  return {
    ok: true,
    sheet: { name: ss.getName(), url: ss.getUrl(), updated: file.getLastUpdated().toISOString(), timeZone: ss.getSpreadsheetTimeZone() },
    formulas: top ? {
      finalMargin: top.getRange(PC.firstRow, PC.col.finalMargin).getFormula(),
      shopMargin: top.getRange(PC.firstRow, PC.col.shopMargin).getFormula(),
      keepPrice: top.getRange(PC.firstRow, PC.col.keepPrice).getFormula()
    } : null,
    rows: rows,
    data: readData_(),
    servedAt: new Date().toISOString()
  };
}

/** The newest "Coco Local - Price checker data (...)" Google Sheet in the Coco Local folder. */
function readData_() {
  const folder = DriveApp.getFolderById(DATA_FOLDER_ID);
  const it = folder.searchFiles("title contains '" + PC.dataPrefix + "' and mimeType = 'application/vnd.google-apps.spreadsheet' and trashed = false");
  let best = null;
  while (it.hasNext()) {
    const f = it.next();
    if (f.getName().indexOf(PC.dataPrefix) !== 0) continue;
    if (!best || f.getDateCreated() > best.getDateCreated()) best = f;
  }
  if (!best) return null;
  const ss = SpreadsheetApp.openById(best.getId());
  const tab = function (name) {
    const sh = ss.getSheetByName(name);
    if (!sh || sh.getLastRow() < 2) return [];
    const v = sh.getRange(1, 1, sh.getLastRow(), sh.getLastColumn()).getValues();
    const head = v[0].map(String);
    return v.slice(1).filter(function (r) { return r.join('') !== ''; }).map(function (r) {
      const o = {};
      head.forEach(function (h, i) { o[h] = r[i] instanceof Date ? r[i].toISOString() : r[i]; });
      return o;
    });
  };
  return { name: best.getName(), url: best.getUrl(), created: best.getDateCreated().toISOString(),
           items: tab('Items'), nearby: tab('Nearby prices'), shops: tab('Shops') };
}

// ---------- write ----------

function approve_(b) {
  const price = Math.round(Number(b.price) * 100) / 100;
  if (!(price >= PC.minPrice && price <= PC.maxPrice)) return { ok: false, error: 'bad_price' };
  const found = findRow_(b.tab, b.num, b.product);
  if (!found.ok) return found;
  const sh = found.sheet, r = found.row;
  const cell = sh.getRange(r, PC.col.final);
  if (cell.getFormula()) return { ok: false, error: 'formula', message: 'The final price cell has a formula in the sheet.' };
  const before = num_(cell.getValue());
  // expected = the price the website showed. null means it showed a blank cell.
  if (b.expected !== undefined && !nearly_(before, b.expected === null ? null : Number(b.expected))) {
    return { ok: false, error: 'changed', current: before };
  }
  const colourBefore = String(cell.getBackground() || '').toLowerCase();
  const when = new Date();
  const stamp = Utilities.formatDate(when, sheet_().getSpreadsheetTimeZone(), 'd MMM yyyy HH:mm');
  cell.setValue(price).setBackground(PC.yours);
  appendNote_(cell, 'Approved £' + price.toFixed(2) + ' on the price checker, ' + stamp + '. Was ' + (before === null ? 'blank' : '£' + before.toFixed(2)) + '.');
  const ap = approvalCols_(sh, true);
  const apPriceCell = sh.getRange(r, ap.price), apOnCell = sh.getRange(r, ap.on);
  const approvedBefore = apPriceCell.getValue(), approvedOnBefore = apOnCell.getValue();
  apPriceCell.setValue(price).setNumberFormat('£0.00');
  apOnCell.setValue(when).setNumberFormat('d mmm yyyy hh:mm');
  setTick_(sh, r, true);
  log_([when, sh.getName(), b.num, found.product, 'Approved', before, price, colourBefore, b.note ? String(b.note).slice(0, 300) : '',
        approvedBefore, approvedOnBefore]);
  SpreadsheetApp.flush();
  return { ok: true, row: readRow_(sh, r) };
}

function undo_(b) {
  const found = findRow_(b.tab, b.num, b.product);
  if (!found.ok) return found;
  const sh = found.sheet, r = found.row;
  const ap = approvalCols_(sh, false);
  const log = sheet_().getSheetByName(PC.logTab);
  if (!ap || !log || log.getLastRow() < 2) return { ok: false, error: 'nothing_to_undo' };
  const entries = log.getRange(2, 1, log.getLastRow() - 1, PC.logHeaders.length).getValues();
  let last = null;
  for (let i = entries.length - 1; i >= 0; i--) {
    const e = entries[i];
    if (e[1] === sh.getName() && Number(e[2]) === Number(b.num)) { last = e; break; }
  }
  if (!last || last[4] !== 'Approved') return { ok: false, error: 'nothing_to_undo' };
  const cell = sh.getRange(r, PC.col.final);
  if (cell.getFormula()) return { ok: false, error: 'formula', message: 'The final price cell has a formula in the sheet.' };
  const now = num_(cell.getValue());
  if (!nearly_(now, num_(last[6]))) return { ok: false, error: 'changed', current: now };
  const before = num_(last[5]);
  if (before === null) cell.clearContent(); else cell.setValue(before);
  cell.setBackground(last[7] ? String(last[7]) : null);
  const stamp = Utilities.formatDate(new Date(), sheet_().getSpreadsheetTimeZone(), 'd MMM yyyy HH:mm');
  appendNote_(cell, 'Approval undone on the price checker, ' + stamp + '. Back to ' + (before === null ? 'blank' : '£' + before.toFixed(2)) + '.');
  // Put back the approval this one replaced (if any), so an earlier approval is not lost.
  if (last[9] === '' || last[9] === null) sh.getRange(r, ap.price).clearContent(); else sh.getRange(r, ap.price).setValue(last[9]);
  if (last[10] === '' || last[10] === null) sh.getRange(r, ap.on).clearContent(); else sh.getRange(r, ap.on).setValue(last[10]);
  if (last[9] === '' || last[9] === null) setTick_(sh, r, false);
  log_([new Date(), sh.getName(), b.num, found.product, 'Undone', now, before, '', '', '', '']);
  SpreadsheetApp.flush();
  return { ok: true, row: readRow_(sh, r) };
}

// ---------- photos ----------

function photo_(b) {
  const id = String(b.id || '');
  if (!/^[A-Za-z0-9_-]{10,100}$/.test(id)) return { ok: false, error: 'bad_id' };
  const file = DriveApp.getFileById(id);
  let inFolder = false;
  const parents = file.getParents();
  while (parents.hasNext()) { if (parents.next().getId() === PHOTO_FOLDER_ID) { inFolder = true; break; } }
  if (!inFolder) return { ok: false, error: 'not_a_product_photo' };
  const blob = file.getBlob();
  const type = blob.getContentType();
  if (!/^image\/(jpeg|png|webp)$/.test(type)) return { ok: false, error: 'not_an_image' };
  const bytes = blob.getBytes();
  if (bytes.length > 3 * 1024 * 1024) return { ok: false, error: 'too_big' };
  return { ok: true, type: type, data: Utilities.base64Encode(bytes) };
}

// ---------- helpers ----------

/** Fills "Recommended price" / "Why recommended" for every row the website sent (matched by # and product name;
 *  rows not sent are cleared so nothing stale is left). Never touches the final price or any other column. */
function recommend_(b) {
  if (!b || !Array.isArray(b.rows)) return { ok: false, error: 'bad_request' };
  const stamp = Utilities.formatDate(new Date(), sheet_().getSpreadsheetTimeZone(), 'd MMM yyyy HH:mm');
  let written = 0;
  PC.tabs.forEach(function (tabName) {
    const sh = sheet_().getSheetByName(tabName);
    if (!sh || sh.getLastRow() < PC.firstRow) return;
    const want = {};
    b.rows.forEach(function (r) { if (r && r.tab === tabName) want[Number(r.num)] = r; });
    const n = sh.getLastRow() - PC.firstRow + 1;
    const v = sh.getRange(PC.firstRow, 1, n, PC.col.product).getValues();
    const onColR = findHeader_(sh, PC.onCheckerHeader);
    const onVals = onColR ? sh.getRange(PC.firstRow, onColR, n, 1).getValues() : null;
    const priceCol = headerCol_(sh, PC.recommendedHeader, 110), whyCol = headerCol_(sh, PC.whyHeader, 360);
    const oldP = sh.getRange(PC.firstRow, priceCol, n, 1).getValues(), oldW = sh.getRange(PC.firstRow, whyCol, n, 1).getValues();
    const prices = [], whys = [];
    for (let i = 0; i < n; i++) {
      if (onVals && onVals[i][0] !== true) { prices.push([oldP[i][0]]); whys.push([oldW[i][0]]); continue; }   // hidden row: leave as is
      const r = want[Number(v[i][0])];
      const ok = r && String(v[i][PC.col.product - 1]).trim() === String(r.product).trim() && Number(r.price) >= PC.minPrice && Number(r.price) <= PC.maxPrice;
      prices.push([ok ? Math.round(Number(r.price) * 100) / 100 : '']);
      whys.push([ok ? String(r.why).slice(0, 400) : '']);
      if (ok) written++;
    }
    sh.getRange(PC.firstRow, priceCol, n, 1).setValues(prices).setNumberFormat('£0.00');
    sh.getRange(PC.firstRow, whyCol, n, 1).setValues(whys).setWrap(false);
    sh.getRange(PC.headerRow, priceCol).setNote('From the price checker, ' + stamp + '. Competitor prices are dated checks, not live prices.');
  });
  log_([new Date(), '', '', '', 'Recommended prices written', '', '', '', written + ' rows', '', '']);
  SpreadsheetApp.flush();
  return { ok: true, written: written };
}

/** Sets (or clears) the "Offer" cell for one row, e.g. "2 for £3", "3 for 2", "BOGOF". Adds the column the first
 *  time. Only that cell changes; the final price and Deliveroo are untouched. */
function offer_(b) {
  const text = String(b && b.offer !== undefined && b.offer !== null ? b.offer : '').replace(/\s+/g, ' ').trim().slice(0, 60);
  const found = findRow_(b.tab, b.num, b.product);
  if (!found.ok) return found;
  const sh = found.sheet, r = found.row;
  const cell = sh.getRange(r, headerCol_(sh, PC.offerHeader, 140));
  const before = str_(cell.getValue());
  cell.setValue(text);
  log_([new Date(), sh.getName(), b.num, found.product, text ? 'Offer set' : 'Offer cleared', before, text, '', '', '', '']);
  SpreadsheetApp.flush();
  return { ok: true, offer: text };
}

/** Takes one row off the price checker (b.removed true) or puts it back (false). On tabs with "On price checker" it
 *  unticks / ticks that box; elsewhere it ticks / unticks a "Removed from checker" column (added the first time).
 *  Nothing else changes: the row, its prices and Deliveroo are untouched. */
function remove_(b) {
  const found = findRow_(b.tab, b.num, b.product);
  if (!found.ok) return found;
  const sh = found.sheet, r = found.row, removed = b.removed === true;
  const onCol = findHeader_(sh, PC.onCheckerHeader);
  let cell;
  if (onCol) {
    cell = sh.getRange(r, onCol);
    cell.setValue(!removed);
  } else {
    const c = headerCol_(sh, PC.removedHeader, 120);
    cell = sh.getRange(r, c);
    if (cell.getDataValidation() === null) cell.insertCheckboxes();
    cell.setValue(removed);
  }
  log_([new Date(), sh.getName(), b.num, found.product, removed ? 'Removed from checker' : 'Put back on checker', '', '', '', '', '', '']);
  SpreadsheetApp.flush();
  return { ok: true, removed: removed };
}

/** The column with this header in row 4, or 0. */
function findHeader_(sh, header) {
  const lastCol = Math.max(sh.getLastColumn(), PC.col.note);
  const head = sh.getRange(PC.headerRow, 1, 1, lastCol).getValues()[0].map(function (h) { return String(h).trim(); });
  return head.indexOf(header) + 1;
}

/** Finds a column by its header in row 4, or adds it after the last used column (never over anything you typed). */
function headerCol_(sh, header, width) {
  const lastCol = Math.max(sh.getLastColumn(), PC.col.note);
  const head = sh.getRange(PC.headerRow, 1, 1, lastCol).getValues()[0].map(function (h) { return String(h).trim(); });
  let col = head.indexOf(header) + 1;
  if (col) return col;
  col = sh.getLastColumn() + 1;
  sh.getRange(PC.headerRow, col).setValue(header);
  sh.getRange(PC.headerRow, PC.col.note).copyFormatToRange(sh, col, col, PC.headerRow, PC.headerRow);
  sh.setColumnWidth(col, width);
  return col;
}

function findRow_(tabName, num, product) {
  if (PC.tabs.indexOf(tabName) < 0) return { ok: false, error: 'bad_tab' };
  const sh = sheet_().getSheetByName(tabName);
  if (!sh || sh.getLastRow() < PC.firstRow) return { ok: false, error: 'bad_tab' };
  const n = sh.getLastRow() - PC.firstRow + 1;
  const v = sh.getRange(PC.firstRow, 1, n, PC.col.product).getValues();
  for (let i = 0; i < n; i++) {
    if (Number(v[i][0]) === Number(num)) {
      const name = String(v[i][PC.col.product - 1]).trim();
      if (product && name !== String(product).trim()) return { ok: false, error: 'row_moved', message: 'Row ' + num + ' is now "' + name + '".' };
      return { ok: true, sheet: sh, row: PC.firstRow + i, product: name };
    }
  }
  return { ok: false, error: 'row_missing' };
}

function readRow_(sh, r) {
  const ap = approvalCols_(sh, false);
  const cell = sh.getRange(r, PC.col.final);
  return {
    tab: sh.getName(), row: r,
    num: num_(sh.getRange(r, PC.col.num).getValue()),
    final: num_(cell.getValue()),
    finalColour: String(cell.getBackground() || '').toLowerCase(),
    finalNote: cell.getNote() || '',
    finalMargin: num_(sh.getRange(r, PC.col.finalMargin).getValue()),
    approvedPrice: ap ? num_(sh.getRange(r, ap.price).getValue()) : null,
    approvedOn: ap ? iso_(sh.getRange(r, ap.on).getValue()) : null
  };
}

/** Finds the "Approved price" / "Approved on" columns by their headers. With create, adds them after the last used
 *  column (never over anything you typed). */
function approvalCols_(sh, create) {
  const lastCol = Math.max(sh.getLastColumn(), PC.col.note);
  const head = sh.getRange(PC.headerRow, 1, 1, lastCol).getValues()[0].map(function (h) { return String(h).trim(); });
  let price = head.indexOf(PC.approvedPriceHeader) + 1;
  let on = head.indexOf(PC.approvedOnHeader) + 1;
  if (price && on) return { price: price, on: on };
  if (!create) return null;
  const style = sh.getRange(PC.headerRow, PC.col.note);
  if (!price) {
    price = sh.getLastColumn() + 1;
    sh.getRange(PC.headerRow, price).setValue(PC.approvedPriceHeader);
    style.copyFormatToRange(sh, price, price, PC.headerRow, PC.headerRow);
    sh.setColumnWidth(price, 110);
  }
  if (!on) {
    on = sh.getLastColumn() + 1;
    sh.getRange(PC.headerRow, on).setValue(PC.approvedOnHeader);
    style.copyFormatToRange(sh, on, on, PC.headerRow, PC.headerRow);
    sh.setColumnWidth(on, 140);
  }
  return { price: price, on: on };
}

/** Ticks or clears the "Approved" tick box of one row, on tabs that have that column. */
function setTick_(sh, r, on) {
  const c = findHeader_(sh, PC.approvedTickHeader);
  if (c) sh.getRange(r, c).setValue(on === true);
}

/** Run ONCE from the editor (21 Dec 2026): builds the "New items (21 Dec)" tab from the CSV in Drive
 *  (all 500 next products; all 500 ticked "On price checker", per Chat 21 Dec 18:38). Refuses if the tab already exists.
 *  Touches no other tab. Undo: delete the tab. */
function buildNewItemsTab() {
  const ss = SpreadsheetApp.getActive();
  const name = PC.tabs[2];
  if (ss.getSheetByName(name)) throw new Error('"' + name + '" already exists: nothing changed.');
  const csv = Utilities.parseCsv(DriveApp.getFileById(PC.newItemsCsvId).getBlob().getDataAsString('UTF-8'));
  const head = csv[0], body = csv.slice(1);
  const width = head.length;
  const data = body.map(function (r) {
    return r.map(function (x, j) {
      if (x === 'TRUE') return true;
      if (x === 'FALSE') return false;
      if (x !== '' && x.charAt(0) !== '=' && !isNaN(Number(x)) && j !== 27) return Number(x);   // col AB = barcodes, keep as text
      return x;
    });
  });
  const sh = ss.insertSheet(name, ss.getSheets().length);
  sh.getRange(1, 1).setValue('Coco Local: next products for Deliveroo (21 Dec 2026), not on Deliveroo yet').setFontWeight('bold').setFontSize(12);
  sh.getRange(2, 1).setValue('All 500 from the next-500 v3 list. Tick "On price checker" to show a row on the website (all 500 ticked to start: 308 vapes and 192 other products; untick any you want hidden). "Approved" ticks itself when you approve on the website. Orange final price = recommended price (21 Dec rule). Rival prices are 18 Dec snapshots, same pack only, not live. Nothing here changes Deliveroo.').setWrap(false);
  sh.getRange(PC.headerRow, 1, 1, width).setValues([head]);
  const top = ss.getSheetByName(PC.tabs[0]);
  top.getRange(PC.headerRow, 1, 1, 1).copyFormatToRange(sh, 1, width, PC.headerRow, PC.headerRow);
  sh.getRange(PC.headerRow, 1, 1, width).setWrap(true);
  sh.getRange(PC.firstRow, 1, data.length, width).setValues(data);
  const n = data.length, f = PC.firstRow;
  const money = ['C', 'F', 'I', 'J', 'K', 'L', 'M', 'N', 'O', 'T', 'AD'];
  money.forEach(function (c) { sh.getRange(c + f + ':' + c + (f + n - 1)).setNumberFormat('£0.00'); });
  sh.getRange('C' + f + ':C' + (f + n - 1)).setNumberFormat('£0.0000');
  sh.getRange('E' + f + ':E' + (f + n - 1)).setNumberFormat('0%');
  ['G', 'H', 'P'].forEach(function (c) { sh.getRange(c + f + ':' + c + (f + n - 1)).setNumberFormat('0%;[Red]-0%'); });
  sh.getRange('AE' + f + ':AE' + (f + n - 1)).setNumberFormat('d mmm yyyy hh:mm');
  sh.getRange('O' + f + ':O' + (f + n - 1)).setBackground('#fde2c4');
  sh.getRange('R' + f + ':S' + (f + n - 1)).insertCheckboxes();
  sh.getRange(f, 1, n, width).setFontFamily('Arial').setFontSize(10);
  sh.setFrozenRows(PC.headerRow); sh.setFrozenColumns(2);
  sh.setColumnWidth(2, 320); sh.setColumnWidth(17, 220); sh.setColumnWidth(21, 360); sh.setColumnWidth(26, 300); sh.setColumnWidth(27, 300);
  log_([new Date(), name, '', '', 'Tab built from ' + DriveApp.getFileById(PC.newItemsCsvId).getName(), '', '', '', n + ' rows', '', '']);
  Logger.log('Built "' + name + '" with ' + n + ' rows.');
}

function log_(row) {
  const ss = sheet_();
  let log = ss.getSheetByName(PC.logTab);
  if (!log) {
    log = ss.insertSheet(PC.logTab);
    log.getRange(1, 1, 1, PC.logHeaders.length).setValues([PC.logHeaders]).setFontWeight('bold');
    log.setFrozenRows(1);
  }
  log.appendRow(row);
  log.getRange(log.getLastRow(), 1).setNumberFormat('d mmm yyyy hh:mm');
}

function appendNote_(cell, text) {
  const old = cell.getNote();
  cell.setNote(old ? old + '\n' + text : text);
}

function withLock_(fn) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(15000)) return { ok: false, error: 'busy' };
  try { return fn(); } finally { lock.releaseLock(); }
}

function json_(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }
function num_(v) { return typeof v === 'number' && isFinite(v) ? v : (v !== '' && v !== null && !isNaN(Number(v)) && typeof v !== 'boolean' && !(v instanceof Date) ? Number(v) : null); }
function str_(v) { return v === null || v === undefined ? '' : String(v); }
function iso_(v) { return v instanceof Date ? v.toISOString() : (v ? String(v) : null); }
function nearly_(a, b) { return (a === null && (b === null || isNaN(b))) || (a !== null && Math.abs(a - b) < 0.005); }
function same_(a, b) {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}
