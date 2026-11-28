/**
 * ADHARA — configure PIN_PORTARIA nas Propriedades do script.
 * Publique como aplicativo da Web, executando como proprietário e acessível a todos.
 */
const SPREADSHEET_ID = '1-0yFnJcV18779nKR4SsKcBBFzWPeMoNZIMB4QJjVqEU';
const LIMITE_POR_DIA = 350;
const DIAS_EVENTO = ['19/12', '20/12'];
const CABECALHO = ['ID', 'DataHoraRegistro', 'Nome', 'Telefone', 'DataEvento', 'StatusPulseira', 'ConsentimentoWhatsApp'];
const TEMPO_SESSAO_SEGUNDOS = 21600;
const BLOQUEIO_MS = 5 * 60 * 1000;

/** Retorna somente a disponibilidade, sem expor dados pessoais. */
function doGet() {
  const lock = LockService.getScriptLock();
  let adquirido = false;
  try {
    lock.waitLock(15000);
    adquirido = true;
    return resposta({ success: true, apiVersion: 2, regraDuplicidade: 'nome', duplicidadeEntreDias: true, consentimentoObrigatorio: true, vagas: contarVagas(linhas(obterAba())) });
  } catch (erro) {
    console.error('Erro ao consultar disponibilidade: ' + erro);
    return resposta({ success: false, message: 'Não foi possível consultar as vagas. Tente novamente.' });
  } finally {
    if (adquirido) lock.releaseLock();
  }
}

/** Serializa cadastros, inicialização e alterações de status com o mesmo lock. */
function doPost(e) {
  const lock = LockService.getScriptLock();
  let adquirido = false;
  try {
    const dados = JSON.parse(e.postData.contents);
    lock.waitLock(15000);
    adquirido = true;
    let resultado;
    if (dados.action === 'login') {
      resultado = entrar(dados.pin);
    } else if (dados.action === 'register') {
      resultado = cadastrar(dados);
    } else if (dados.action === 'list' || dados.action === 'toggleStatus' || dados.action === 'logout') {
      if (!sessaoValida(dados.token)) {
        resultado = { success: false, code: 'UNAUTHORIZED', message: 'Sessão inválida ou expirada. Entre novamente.' };
      } else if (dados.action === 'list') {
        resultado = listar();
      } else if (dados.action === 'toggleStatus') {
        resultado = alterarStatus(dados);
      } else {
        CacheService.getScriptCache().remove('sessao_' + dados.token);
        resultado = { success: true };
      }
    } else {
      resultado = { success: false, message: 'Operação inválida.' };
    }
    return resposta(resultado);
  } catch (erro) {
    console.error('Erro ao processar solicitação: ' + erro);
    return resposta({ success: false, message: 'Não foi possível processar a solicitação. Tente novamente.' });
  } finally {
    if (adquirido) lock.releaseLock();
  }
}

function resposta(dados) {
  return ContentService.createTextOutput(JSON.stringify(dados)).setMimeType(ContentService.MimeType.JSON);
}

/** Inicializa a aba sob lock e mantém telefone e data como texto. */
function obterAba() {
  const planilha = SpreadsheetApp.openById(SPREADSHEET_ID);
  let aba = planilha.getSheetByName('Inscricoes');
  if (!aba) {
    aba = planilha.insertSheet('Inscricoes');
    aba.getRange(1, 1, 1, CABECALHO.length).setValues([CABECALHO]);
    aba.setFrozenRows(1);
    SpreadsheetApp.flush();
  }
  const cabecalhoAnterior = aba.getRange(1, 1, 1, 6).getValues()[0];
  if (CABECALHO.slice(0, 6).some((valor, indice) => cabecalhoAnterior[indice] !== valor)) {
    throw new Error('Cabeçalho da aba Inscricoes inválido.');
  }
  if (aba.getMaxColumns() < CABECALHO.length) {
    aba.insertColumnsAfter(aba.getMaxColumns(), CABECALHO.length - aba.getMaxColumns());
  }
  const cabecalhoConsentimento = aba.getRange(1, 7).getValue();
  if (!cabecalhoConsentimento) {
    const total = aba.getLastRow() - 1;
    const valores = total > 0 ? aba.getRange(2, 7, total, 1).getValues() : [];
    if (valores.some(linha => linha[0] !== '')) {
      throw new Error('A coluna 7 contém dados sem cabeçalho; revise antes da migração.');
    }
    aba.getRange(1, 7).setValue(CABECALHO[6]);
    SpreadsheetApp.flush();
  } else if (cabecalhoConsentimento !== CABECALHO[6]) {
    throw new Error('A coluna 7 já está em uso; revise antes da migração.');
  }
  return aba;
}

function linhas(aba) {
  const total = aba.getLastRow() - 1;
  if (total <= 0) return [];
  const registros = aba.getRange(2, 1, total, CABECALHO.length).getValues();
  registros.forEach((registro, indice) => {
    if (registro[4] instanceof Date) {
      registro[4] = Utilities.formatDate(registro[4], aba.getParent().getSpreadsheetTimeZone(), 'dd/MM');
    }
    if ((registro[0] !== '' || registro[4] !== '') && DIAS_EVENTO.indexOf(registro[4]) === -1) {
      throw new Error('Data do evento inválida na linha ' + (indice + 2) + '.');
    }
  });
  return registros;
}

function contarVagas(registros) {
  const vagas = { '19/12': LIMITE_POR_DIA, '20/12': LIMITE_POR_DIA };
  registros.forEach(registro => {
    if (DIAS_EVENTO.indexOf(registro[4]) !== -1) vagas[registro[4]] = Math.max(0, vagas[registro[4]] - 1);
  });
  return vagas;
}

function normalizarNome(nome) {
  return String(nome).normalize('NFC').trim().replace(/\s+/g, ' ').toLocaleUpperCase('pt-BR').normalize('NFC');
}

function cadastrar(dados) {
  const nome = typeof dados.nome === 'string' ? normalizarNome(dados.nome) : '';
  const telefone = typeof dados.telefone === 'string' ? dados.telefone.replace(/\D/g, '') : '';
  const dia = dados.dataEvento;
  if (nome.length < 3 || nome.length > 120 || /^[=+\-@]/.test(nome) ||
      !/^\d{10,11}$/.test(telefone) || DIAS_EVENTO.indexOf(dia) === -1) {
    return { success: false, message: 'Confira o nome, o telefone com DDD e a data escolhida.' };
  }
  if (dados.autorizoWhatsapp !== true) {
    return { success: false, message: 'Autorize o contato por WhatsApp para concluir a inscrição.' };
  }
  const aba = obterAba();
  const registros = linhas(aba);
  if (contarVagas(registros)[dia] <= 0) {
    return { success: false, message: 'Vagas esgotadas para este dia.' };
  }
  if (registros.some(registro => normalizarNome(registro[2]) === nome)) {
    return { success: false, message: 'Este nome completo já está inscrito. Em caso de dúvida, entre em contato com a organização.' };
  }
  const id = Utilities.getUuid();
  const linha = aba.getLastRow() + 1;
  aba.getRange(linha, 4, 1, 2).setNumberFormat('@');
  aba.getRange(linha, 1, 1, CABECALHO.length).setValues([[id, new Date(), nome, telefone, dia, 'Pendente', 'Sim']]);
  SpreadsheetApp.flush();
  return { success: true, id: id };
}

/** Limite global de tentativas reduz ataques automatizados; não substitui autenticação individual. */
function entrar(pin) {
  const propriedades = PropertiesService.getScriptProperties();
  const pinCorreto = propriedades.getProperty('PIN_PORTARIA');
  if (!pinCorreto || !/^\d{8,64}$/.test(pinCorreto)) {
    throw new Error('Configure PIN_PORTARIA com 8 a 64 dígitos nas propriedades do script.');
  }
  const agora = Date.now();
  const bloqueadoAte = Number(propriedades.getProperty('LOGIN_BLOQUEADO_ATE') || 0);
  if (agora < bloqueadoAte) return { success: false, message: 'Muitas tentativas. Aguarde 5 minutos e tente novamente.' };
  if (typeof pin !== 'string' || pin !== pinCorreto) {
    const tentativas = Number(propriedades.getProperty('LOGIN_TENTATIVAS') || 0) + 1;
    if (tentativas >= 5) {
      propriedades.setProperty('LOGIN_BLOQUEADO_ATE', String(agora + BLOQUEIO_MS));
      propriedades.deleteProperty('LOGIN_TENTATIVAS');
      return { success: false, message: 'Muitas tentativas. Aguarde 5 minutos e tente novamente.' };
    }
    propriedades.setProperty('LOGIN_TENTATIVAS', String(tentativas));
    return { success: false, message: 'PIN incorreto.' };
  }
  propriedades.deleteProperty('LOGIN_TENTATIVAS');
  propriedades.deleteProperty('LOGIN_BLOQUEADO_ATE');
  const token = Utilities.getUuid() + Utilities.getUuid();
  CacheService.getScriptCache().put('sessao_' + token, pinCorreto, TEMPO_SESSAO_SEGUNDOS);
  return { success: true, token: token };
}

function sessaoValida(token) {
  return typeof token === 'string' && /^[a-f0-9-]{72}$/i.test(token) &&
    !!PropertiesService.getScriptProperties().getProperty('PIN_PORTARIA') &&
    CacheService.getScriptCache().get('sessao_' + token) === PropertiesService.getScriptProperties().getProperty('PIN_PORTARIA');
}

function listar() {
  const registros = linhas(obterAba());
  return {
    success: true,
    inscritos: registros.map(registro => ({
      id: String(registro[0]), nome: String(registro[2]), telefone: String(registro[3]),
      dataEvento: String(registro[4]), status: String(registro[5]),
      consentimentoWhatsapp: registro[6] ? String(registro[6]) : 'Não informado'
    }))
  };
}

function alterarStatus(dados) {
  if (typeof dados.id !== 'string' || ['Pendente', 'Entregue'].indexOf(dados.novoStatus) === -1) {
    return { success: false, message: 'Dados de atualização inválidos.' };
  }
  const aba = obterAba();
  const registros = linhas(aba);
  const indice = registros.findIndex(registro => String(registro[0]) === dados.id);
  if (indice < 0) return { success: false, message: 'Inscrição não encontrada.' };
  aba.getRange(indice + 2, 6).setValue(dados.novoStatus);
  SpreadsheetApp.flush();
  return { success: true };
}
