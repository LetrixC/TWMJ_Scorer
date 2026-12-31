// Decode and validate the Fansyu tip FPS QR payload, including CRC-16/CCITT-FALSE.
// Uses a dummy proxy so the test does not depend on the owner's real FPS ID.
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import assert from "node:assert/strict";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const html = fs.readFileSync(path.join(root, "index.html"), "utf8");

function extractFn(name){
  const start = html.indexOf("function " + name + "(");
  assert.notEqual(start, -1, "missing function " + name);
  let i = html.indexOf("{", start), depth = 0;
  for(; i < html.length; i++){
    if(html[i] === "{") depth++;
    else if(html[i] === "}"){ depth--; if(depth === 0) return html.slice(start, i + 1); }
  }
  throw new Error("unclosed function " + name);
}

const TIP_AMOUNT = "7.00";
const src = [
  "const TIP_AMOUNT = " + JSON.stringify(TIP_AMOUNT) + ";",
  extractFn("emvTlv"),
  extractFn("emvCrc16"),
  extractFn("tipPhoneProxy"),
  extractFn("fpsTipPayload"),
  "return {fpsTipPayload, emvCrc16};"
].join("\n");
const {fpsTipPayload, emvCrc16} = new Function(src)();

function parseTlv(s){
  const out = [];
  let i = 0;
  while(i < s.length){
    assert.ok(i + 4 <= s.length, "truncated TLV at " + i);
    const id = s.slice(i, i + 2);
    const len = Number(s.slice(i + 2, i + 4));
    assert.ok(Number.isInteger(len) && len >= 1 && len <= 99, "bad length for " + id);
    const value = s.slice(i + 4, i + 4 + len);
    assert.equal(value.length, len, "short value for " + id);
    out.push({id, value});
    i += 4 + len;
  }
  return out;
}

function field(list, id){
  const hit = list.find(x => x.id === id);
  assert.ok(hit, "missing ID " + id);
  return hit.value;
}

function validate(payload, expect){
  assert.match(payload, /^[0-9A-Za-z.+@_-]+$/, "payload should be EMV ans text");
  assert.ok(payload.endsWith(payload.slice(-4)), "CRC present");
  const crcAt = payload.lastIndexOf("6304");
  assert.equal(crcAt, payload.length - 8, "CRC must be the last data object");
  const body = payload.slice(0, crcAt + 4);
  const crc = payload.slice(crcAt + 4);
  assert.equal(crc, emvCrc16(body), "CRC-16/CCITT-FALSE mismatch");
  assert.equal(crc, crc.toUpperCase(), "CRC must be uppercase hex");

  const rootFields = parseTlv(payload);
  assert.equal(field(rootFields, "00"), "01");
  assert.equal(field(rootFields, "01"), "12");
  assert.equal(field(rootFields, "52"), "0000");
  assert.equal(field(rootFields, "53"), "344");
  assert.equal(field(rootFields, "54"), "7.00");
  assert.equal(field(rootFields, "58"), "HK");
  assert.equal(field(rootFields, "59"), "NA");
  assert.equal(field(rootFields, "60"), "HK");
  assert.equal(field(rootFields, "63"), crc);

  const merchant = parseTlv(field(rootFields, "26"));
  assert.equal(field(merchant, "00"), "hk.com.hkicl");
  assert.equal(field(merchant, expect.proxyId), expect.proxyValue);
  assert.equal(merchant.length, 2, "FPS template should be GUID plus one proxy");
}

const cases = [
  {proxy:{type:"phone", value:"91234567"}, proxyId:"03", proxyValue:"+852-91234567"},
  {proxy:{type:"phone", value:"+852-91234567"}, proxyId:"03", proxyValue:"+852-91234567"},
  {proxy:{type:"email", value:"tip@example.com"}, proxyId:"04", proxyValue:"tip@example.com"},
  {proxy:{type:"fps_id", value:"1234567"}, proxyId:"02", proxyValue:"1234567"}
];

for(const c of cases){
  const payload = fpsTipPayload(c.proxy);
  validate(payload, c);
  console.log("ok", c.proxy.type, payload);
}

// A flipped CRC must fail validation.
{
  const payload = fpsTipPayload(cases[0].proxy);
  const bad = payload.slice(0, -1) + (payload.endsWith("0") ? "1" : "0");
  let failed = false;
  try{ validate(bad, cases[0]); }catch(e){ failed = true; }
  assert.equal(failed, true, "tampered CRC should fail");
}

const live = html.match(/const TIP_FPS_PROXY = \{type:"([^"]+)", value:"([^"]+)"\}/);
assert.ok(live, "TIP_FPS_PROXY missing");
assert.equal(live[1], "phone");
assert.equal(live[2], "51458831");
const livePayload = fpsTipPayload({type:live[1], value:live[2]});
validate(livePayload, {proxyId:"03", proxyValue:"+852-51458831"});
const liveFields = parseTlv(livePayload);
const liveMerchant = parseTlv(field(liveFields, "26"));
console.log("live payload", livePayload);
console.log(JSON.stringify({
  "00": field(liveFields, "00"),
  "01": field(liveFields, "01"),
  "26.00": field(liveMerchant, "00"),
  "26.03": field(liveMerchant, "03"),
  "52": field(liveFields, "52"),
  "53": field(liveFields, "53"),
  "54": field(liveFields, "54"),
  "58": field(liveFields, "58"),
  "59": field(liveFields, "59"),
  "60": field(liveFields, "60"),
  "63": field(liveFields, "63")
}, null, 2));
console.log("fps payload tests passed");
