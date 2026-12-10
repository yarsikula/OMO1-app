'use strict';
// Minimal DMN decision-table evaluator.
// Reads the real .dmn file from /process and evaluates it with the hit policy
// declared in it (the provided table uses FIRST).
const fs = require('fs');
const path = require('path');

const DMN_FILE = path.join(__dirname, '..', 'process', 'complaint-decision.dmn');

function decodeXml(s) {
  return s
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&')
    .trim();
}

function textsOf(xml, tag) {
  const re = new RegExp(`<${tag}\\b[^>]*>\\s*<text>([\\s\\S]*?)</text>\\s*</${tag}>`, 'g');
  const out = [];
  let m;
  while ((m = re.exec(xml))) out.push(decodeXml(m[1]));
  return out;
}

function parseDmn(xml) {
  const hitPolicy = (xml.match(/<decisionTable\b[^>]*hitPolicy="([A-Z_]+)"/) || [])[1] || 'UNIQUE';
  const inputs = [...xml.matchAll(/<input\b[^>]*label="([^"]*)"/g)].map((m) => decodeXml(m[1]));
  const outputs = [...xml.matchAll(/<output\b[^>]*label="([^"]*)"/g)].map((m) => decodeXml(m[1]));
  const rules = [...xml.matchAll(/<rule\b[^>]*id="([^"]*)"[^>]*>([\s\S]*?)<\/rule>/g)].map((m, i) => ({
    number: i + 1,
    id: m[1],
    when: textsOf(m[2], 'inputEntry'),
    then: textsOf(m[2], 'outputEntry'),
  }));
  return { hitPolicy, inputs, outputs, rules };
}

// "Any", "-" or empty match everything. Otherwise compare case-insensitively.
// Values may also be a comma separated list or a quoted FEEL string.
function entryMatches(entry, value) {
  const e = (entry || '').trim();
  if (e === '' || e === '-' || e.toLowerCase() === 'any') return true;
  const options = e.split(',').map((x) => x.trim().replace(/^"(.*)"$/, '$1').toLowerCase());
  return options.includes(String(value ?? '').trim().toLowerCase());
}

let cached = null;
function loadTable() {
  if (!cached) cached = parseDmn(fs.readFileSync(DMN_FILE, 'utf8'));
  return cached;
}

/**
 * Evaluate the complaint decision table.
 * @param {{type:string, severity:string, recurring:string, safety:string}} facts
 * @returns {{matched:boolean, rule?:object, resolutionMethod?:string, responsibility?:string, handler:'Manager'|'Employee'}}
 */
function evaluate(facts, table = loadTable()) {
  const values = [facts.type, facts.severity, facts.recurring, facts.safety];
  const hits = table.rules.filter((r) => r.when.every((entry, i) => entryMatches(entry, values[i])));
  // FIRST: the first matching rule in table order wins.
  const rule = table.hitPolicy === 'FIRST' || hits.length <= 1 ? hits[0] : null;
  if (!rule) {
    // No rule covers this combination: the safe default is to let the manager decide.
    return {
      matched: false,
      hits: hits.map((h) => h.number),
      resolutionMethod: 'No rule matched: individual assessment',
      responsibility: 'Manager',
      handler: 'Manager',
    };
  }
  const [resolutionMethod, responsibility] = rule.then;
  return {
    matched: true,
    rule: { number: rule.number, id: rule.id },
    hits: hits.map((h) => h.number),
    resolutionMethod,
    responsibility,
    // Gateway "Who needs to handle it?" has two branches: Manager / Employee.
    handler: responsibility === 'Manager' ? 'Manager' : 'Employee',
  };
}

module.exports = { evaluate, loadTable, parseDmn, entryMatches };
