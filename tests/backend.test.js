const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const crypto = require('node:crypto');
const path = require('node:path');

function ambiente() {
  const properties = new Map([['PIN_PORTARIA', '12345678']]);
  const cache = new Map();
  let sheet;
  let lockHeld = false;
  const lock = {
    waitLock(timeout) { assert.equal(timeout, 15000); assert.equal(lockHeld, false); lockHeld = true; },
    releaseLock() { assert.equal(lockHeld, true); lockHeld = false; }
  };
  class Sheet {
    constructor() { this.rows = []; }
    getRange(row, column, height = 1, width = 1) {
      assert.equal(lockHeld, true);
      return {
        getValues: () => Array.from({ length: height }, (_, i) =>
          Array.from({ length: width }, (_, j) => (this.rows[row + i - 1] || [])[column + j - 1] ?? '')),
        getValue: () => (this.rows[row - 1] || [])[column - 1] ?? '',
        setValues: values => {
          values.forEach((items, i) => items.forEach((value, j) => {
            this.rows[row + i - 1] ||= [];
            this.rows[row + i - 1][column + j - 1] = value;
          }));
        },
        setValue: value => { this.rows[row - 1][column - 1] = value; },
        setNumberFormat: () => {}
      };
    }
    getLastRow() { return this.rows.length; }
    getMaxColumns() { return 26; }
    getParent() { return { getSpreadsheetTimeZone: () => 'America/Sao_Paulo' }; }
    setFrozenRows() {}
  }
  const context = {
    console, Date, JSON, Math, String, Number,
    LockService: { getScriptLock: () => lock },
    PropertiesService: { getScriptProperties: () => ({
      getProperty: key => properties.get(key) || null,
      setProperty: (key, value) => properties.set(key, value),
      deleteProperty: key => properties.delete(key)
    }) },
    CacheService: { getScriptCache: () => ({
      get: key => cache.get(key) || null, put: (key, value) => cache.set(key, value),
      remove: key => cache.delete(key)
    }) },
    SpreadsheetApp: {
      openById: id => {
        assert.equal(lockHeld, true);
        assert.equal(id, '1-0yFnJcV18779nKR4SsKcBBFzWPeMoNZIMB4QJjVqEU');
        return {
          getSheetByName: () => sheet,
          insertSheet: () => { sheet = new Sheet(); return sheet; }
        };
      },
      flush: () => assert.equal(lockHeld, true)
    },
    Utilities: {
      getUuid: () => crypto.randomUUID(),
      formatDate: (date, timeZone, format) => {
        assert.equal(format, 'dd/MM');
        return new Intl.DateTimeFormat('pt-BR', { timeZone, day: '2-digit', month: '2-digit' }).format(date);
      }
    },
    ContentService: {
      MimeType: { JSON: 'json' },
      createTextOutput: text => ({ setMimeType: () => text })
    }
  };
  vm.createContext(context);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'Code.gs'), 'utf8'), context);
  return {
    get: () => JSON.parse(context.doGet()),
    post: data => JSON.parse(context.doPost({ postData: { contents: JSON.stringify(data) } })),
    properties, get sheet() { return sheet; }
  };
}

test('cadastro impede duplicidade e garante limite independente por dia', () => {
  const app = ambiente();
  assert.equal(app.get().vagas['19/12'], 350);
  const cadastro = { action: 'register', nome: 'Pessoa Teste', telefone: '(61) 99999-9999', dataEvento: '19/12', autorizoWhatsapp: true };
  assert.equal(app.post(cadastro).success, true);
  assert.match(app.post(cadastro).message, /já está inscrito/);
  assert.equal(app.post({ ...cadastro, nome: 'Pessoa Outro Dia', dataEvento: '20/12' }).success, true);
  for (let i = 1; i < 349; i++) {
    app.sheet.rows.push([String(i), new Date(), 'Pessoa Teste', String(61000000000 + i), '19/12', 'Pendente']);
  }
  assert.equal(app.get().vagas['19/12'], 1);
  assert.equal(app.post({ ...cadastro, nome: 'Outra Pessoa', telefone: '61912345678' }).success, true);
  assert.equal(app.post({ ...cadastro, nome: 'Pessoa Final', telefone: '61912345679' }).message, 'Vagas esgotadas para este dia.');
  assert.equal(app.get().vagas['19/12'], 0);
  assert.equal(app.get().vagas['20/12'], 349);
});

test('permite telefone compartilhado e bloqueia mesmo nome em qualquer dia', () => {
  const app = ambiente();
  const cadastro = { action: 'register', telefone: '61999999999', dataEvento: '19/12', autorizoWhatsapp: true };
  for (const nome of ['Maria da Silva', 'Ana da Silva', 'Bia da Silva', 'Caio da Silva']) {
    assert.equal(app.post({ ...cadastro, nome }).success, true);
  }
  assert.equal(app.get().vagas['19/12'], 346);
  assert.match(app.post({ ...cadastro, nome: '  MARIA   DA SILVA ', telefone: '61988888888' }).message, /nome completo já está inscrito/);
  assert.match(app.post({ ...cadastro, nome: 'Maria da Silva', dataEvento: '20/12' }).message, /nome completo já está inscrito/);
  assert.equal(app.get().vagas['20/12'], 350);
  assert.equal(app.sheet.rows[1][2], 'MARIA DA SILVA');
});

test('compara registros antigos com letras mistas e normaliza os novos nomes', () => {
  const app = ambiente();
  app.get();
  app.sheet.rows.push(['id-antigo', new Date(), 'Pessoa DE TeSte', '61912345678', '19/12', 'Pendente', 'Sim']);
  const cadastro = { action: 'register', nome: '  pessoa   de teste ', telefone: '61987654321', dataEvento: '20/12', autorizoWhatsapp: true };
  assert.match(app.post(cadastro).message, /nome completo já está inscrito/);
  assert.equal(app.sheet.rows.length, 2);
  assert.equal(app.sheet.rows[1][2], 'Pessoa DE TeSte');
  assert.equal(app.post({ ...cadastro, nome: '  joão   de souza ' }).success, true);
  assert.equal(app.sheet.rows[2][2], 'JOÃO DE SOUZA');
});

test('compara nomes em formas Unicode equivalentes sem remover acentos', () => {
  const app = ambiente();
  const cadastro = { action: 'register', telefone: '61999999999', dataEvento: '19/12', autorizoWhatsapp: true };
  assert.equal(app.post({ ...cadastro, nome: 'José Silva' }).success, true);
  assert.match(app.post({ ...cadastro, nome: 'JOSE\u0301 SILVA' }).message, /nome completo já está inscrito/);
  assert.equal(app.post({ ...cadastro, nome: 'Jose Silva' }).success, true);
});

test('dados privados e alterações exigem sessão, que é revogada por troca de PIN', () => {
  const app = ambiente();
  const cadastro = app.post({ action: 'register', nome: 'Ana Teste', telefone: '61912345678', dataEvento: '19/12', autorizoWhatsapp: true });
  assert.equal(app.post({ action: 'list' }).code, 'UNAUTHORIZED');
  assert.equal(app.post({ action: 'toggleStatus', id: cadastro.id, novoStatus: 'Entregue' }).code, 'UNAUTHORIZED');
  const login = app.post({ action: 'login', pin: '12345678' });
  assert.equal(login.success, true);
  assert.equal(app.post({ action: 'toggleStatus', token: login.token, id: cadastro.id, novoStatus: 'Entregue' }).success, true);
  assert.equal(app.post({ action: 'list', token: login.token }).inscritos[0].status, 'Entregue');
  assert.equal(app.post({ action: 'list', token: login.token }).inscritos[0].consentimentoWhatsapp, 'Sim');
  app.properties.set('PIN_PORTARIA', '87654321');
  assert.equal(app.post({ action: 'list', token: login.token }).code, 'UNAUTHORIZED');
  assert.equal(app.get().inscritos, undefined);
});

test('migra planilha anterior sem atribuir consentimento aos registros antigos', () => {
  const app = ambiente();
  const disponibilidade = app.get();
  assert.equal(disponibilidade.apiVersion, 2);
  assert.equal(disponibilidade.regraDuplicidade, 'nome');
  assert.equal(disponibilidade.duplicidadeEntreDias, true);
  assert.equal(disponibilidade.consentimentoObrigatorio, true);
  app.sheet.rows[0].pop();
  app.sheet.rows.push(['id-antigo', new Date(), 'Pessoa Antiga', '61912345678', '19/12', 'Pendente']);
  assert.equal(app.get().success, true);
  assert.equal(app.sheet.rows[0][6], 'ConsentimentoWhatsApp');
  const token = app.post({ action: 'login', pin: '12345678' }).token;
  assert.equal(app.post({ action: 'list', token }).inscritos[0].consentimentoWhatsapp, 'Não informado');
  app.sheet.rows.push(['id-sem-autorizacao', new Date(), 'Pessoa Sem Autorização', '61912345678', '20/12', 'Pendente', 'Não']);
  assert.equal(app.post({ action: 'register', nome: 'Pessoa Nova', telefone: '61912345679', dataEvento: '19/12', autorizoWhatsapp: true }).success, true);
  const inscritos = app.post({ action: 'list', token }).inscritos;
  assert.equal(inscritos[1].consentimentoWhatsapp, 'Não');
  assert.equal(inscritos[2].consentimentoWhatsapp, 'Sim');
});

test('não sobrescreve dados existentes na coluna de consentimento', () => {
  const app = ambiente();
  app.get();
  app.sheet.rows[0].pop();
  app.sheet.rows.push(['id', new Date(), 'Pessoa Antiga', '61912345678', '19/12', 'Pendente', 'dados existentes']);
  assert.equal(app.get().success, false);
  assert.equal(app.sheet.rows[1][6], 'dados existentes');
});

test('conta datas antigas interpretadas pela planilha e impede duplicidade', () => {
  const app = ambiente();
  app.get();
  app.sheet.rows.push(['id-antigo', new Date(), 'Pessoa Antiga', '61912345678', new Date('2026-12-19T03:00:00Z'), 'Pendente']);
  assert.equal(app.get().vagas['19/12'], 349);
  assert.match(app.post({ action: 'register', nome: 'Pessoa Antiga', telefone: '61912345678', dataEvento: '19/12', autorizoWhatsapp: true }).message, /já está inscrito/);
  const token = app.post({ action: 'login', pin: '12345678' }).token;
  assert.equal(app.post({ action: 'list', token }).inscritos[0].dataEvento, '19/12');
});

test('não calcula vagas nem cadastra quando há data antiga inválida', () => {
  const app = ambiente();
  app.get();
  app.sheet.rows.push(['id-antigo', new Date(), 'Pessoa Antiga', '61912345678', 'data inválida', 'Pendente']);
  assert.equal(app.get().success, false);
  assert.equal(app.post({ action: 'register', nome: 'Pessoa Nova', telefone: '61912345679', dataEvento: '19/12', autorizoWhatsapp: true }).success, false);
  assert.equal(app.sheet.rows.length, 2);
});

test('exige autorização explícita de WhatsApp no cadastro', () => {
  const app = ambiente();
  const cadastro = { action: 'register', nome: 'Pessoa Teste', telefone: '61912345678', dataEvento: '19/12' };
  assert.equal(app.post(cadastro).success, false);
  assert.equal(app.post({ ...cadastro, autorizoWhatsapp: false }).success, false);
  assert.equal(app.post({ ...cadastro, autorizoWhatsapp: 'true' }).success, false);
  assert.equal(app.get().vagas['19/12'], 350);
  assert.equal(app.post({ ...cadastro, autorizoWhatsapp: true }).success, true);
  assert.equal(app.sheet.rows[1][6], 'Sim');
});

test('PIN incorreto é limitado e entradas inválidas não geram inscrições', () => {
  const app = ambiente();
  for (let i = 0; i < 5; i++) assert.equal(app.post({ action: 'login', pin: '00000000' }).success, false);
  assert.match(app.post({ action: 'login', pin: '12345678' }).message, /Aguarde/);
  assert.equal(app.post({ action: 'register', nome: '=FORMULA()', telefone: '61912345678', dataEvento: '19/12', autorizoWhatsapp: true }).success, false);
  assert.equal(app.post({ action: 'register', nome: 'Pessoa Teste', telefone: '123', dataEvento: '19/12', autorizoWhatsapp: true }).success, false);
  assert.equal(app.post({ action: 'register', nome: 'Pessoa Teste', telefone: '61912345678', dataEvento: '21/12', autorizoWhatsapp: true }).success, false);
  assert.equal(app.get().vagas['19/12'], 350);
});
