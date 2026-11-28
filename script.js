const API_URL = "https://script.google.com/macros/s/AKfycbxM9sAbwakJ-BtDnhMDnJZYbRfWs_jGFJ-C8nTuer6PjHLpEYfOuKJS1ZxQN9UtNG2sNQ/exec";
// Desative caso a implantação deixe de atender aos requisitos de segurança.
const API_ATUALIZADA = true;
const INICIO_EVENTO = "2026-12-19T19:00:00-03:00";
const CAPACIDADE = 350;
const CHAVE_SESSAO = "adhara_portaria_token";
const $ = id => document.getElementById(id);
let inscritos = [];
let sequenciaVagas = 0;
let sequenciaLista = 0;
let enviandoInscricao = false;
const alteracoesPendentes = new Set();

async function requisicao(dados) {
  if (!API_ATUALIZADA) {
    throw new Error("As inscrições estão sendo configuradas. Tente novamente mais tarde.");
  }
  if (!/^https:\/\/script\.google\.com\/macros\/s\/[^/]+\/exec$/.test(API_URL)) {
    throw new Error("Configure a URL /exec do Apps Script em script.js.");
  }
  const opcoes = dados ? {
    method: "POST",
    headers: { "Content-Type": "text/plain;charset=utf-8" },
    body: JSON.stringify(dados)
  } : { cache: "no-store" };
  let resposta;
  try {
    resposta = await fetch(API_URL, opcoes);
  } catch (erro) {
    const falha = new Error("Falha de conexão com o servidor.");
    falha.code = "NETWORK";
    throw falha;
  }
  if (!resposta.ok) {
    const falha = new Error("Erro de comunicação com o servidor.");
    falha.code = "NETWORK";
    throw falha;
  }
  const resultado = await resposta.json();
  if (!resultado.success) {
    const erro = new Error(resultado.message || "Não foi possível concluir a operação.");
    erro.code = resultado.code;
    throw erro;
  }
  return resultado;
}

function carregando(botao, ativo, texto) {
  botao.disabled = ativo;
  botao.replaceChildren();
  if (ativo) {
    const spinner = document.createElement("span");
    spinner.className = "spinner";
    spinner.setAttribute("aria-hidden", "true");
    botao.append(spinner);
  }
  botao.append(document.createTextNode(texto));
}

function selecionarAba(portaria) {
  $("inscricao").hidden = portaria;
  $("portaria").hidden = !portaria;
  for (const [id, ativa] of [["tabInscricao", !portaria], ["tabPortaria", portaria]]) {
    $(id).classList.toggle("active", ativa);
    if (ativa) $(id).setAttribute("aria-current", "page");
    else $(id).removeAttribute("aria-current");
  }
  if (portaria && sessionStorage.getItem(CHAVE_SESSAO)) {
    mostrarPainel(true);
    atualizarLista();
  }
}

function mostrarPainel(visivel) {
  $("bloqueio").hidden = visivel;
  $("painel").hidden = !visivel;
}

function atualizarContagem() {
  const restante = Math.max(0, new Date(INICIO_EVENTO).getTime() - Date.now());
  if (restante === 0) {
    $("contagemTitulo").textContent = "A PRIMEIRA APRESENTAÇÃO COMEÇOU";
    $("contagemNumeros").hidden = true;
    return;
  }
  const totalSegundos = Math.floor(restante / 1000);
  $("dias").textContent = String(Math.floor(totalSegundos / 86400)).padStart(2, "0");
  $("horas").textContent = String(Math.floor(totalSegundos / 3600) % 24).padStart(2, "0");
  $("minutos").textContent = String(Math.floor(totalSegundos / 60) % 60).padStart(2, "0");
  $("segundos").textContent = String(totalSegundos % 60).padStart(2, "0");
}

async function atualizarVagas() {
  const sequencia = ++sequenciaVagas;
  try {
    const resultado = await requisicao();
    if (sequencia !== sequenciaVagas) return;
    if (resultado.apiVersion !== 2 || Object.hasOwn(resultado, "inscritos")) {
      throw new Error("As inscrições estão sendo configuradas. Tente novamente mais tarde.");
    }
    for (const dia of ["19", "20"]) {
      const vagas = resultado.vagas && resultado.vagas[`${dia}/12`];
      if (!Number.isInteger(vagas) || vagas < 0 || vagas > CAPACIDADE) throw new Error("Resposta de vagas inválida.");
    }
    let totalRestantes = 0;
    let diaEsgotado = false;
    for (const dia of ["19", "20"]) {
      const vagas = resultado.vagas[`${dia}/12`];
      totalRestantes += vagas;
      diaEsgotado = diaEsgotado || vagas === 0;
      $(`inscritos${dia}`).textContent = `Inscrições: ${vagas === 0 ? "pelo menos " : ""}${CAPACIDADE - vagas}`;
      $(`vagas${dia}`).textContent = vagas ? `Restam ${vagas} de ${CAPACIDADE} pulseiras` : "ESGOTADO";
      const opcao = $(`opt${dia}`);
      opcao.disabled = vagas === 0;
      if (opcao.disabled) opcao.checked = false;
    }
    $("totalInscricoes").textContent = `${diaEsgotado ? "Pelo menos " : ""}${CAPACIDADE * 2 - totalRestantes}`;
    $("totalRestantes").textContent = `${totalRestantes} de ${CAPACIDADE * 2}`;
    $("estadoTelefone").textContent = resultado.regraDuplicidade === "nome"
      ? "O mesmo número pode ser usado em várias inscrições."
      : "Atualização pendente: por enquanto, um mesmo telefone pode ser recusado em inscrições para o mesmo dia.";
    $("btnSubmit").disabled = enviandoInscricao || ($("opt19").disabled && $("opt20").disabled);
    $("avisoVagas").textContent = "";
    $("tentarVagas").hidden = true;
  } catch (erro) {
    if (sequencia !== sequenciaVagas) return;
    $("vagas19").textContent = "Não foi possível consultar";
    $("vagas20").textContent = "Não foi possível consultar";
    $("inscritos19").textContent = "Inscrições: —";
    $("inscritos20").textContent = "Inscrições: —";
    $("totalInscricoes").textContent = "—";
    $("totalRestantes").textContent = "—";
    $("estadoTelefone").textContent = "Não foi possível verificar se o número pode ser compartilhado.";
    $("opt19").disabled = true;
    $("opt20").disabled = true;
    $("opt19").checked = false;
    $("opt20").checked = false;
    $("btnSubmit").disabled = true;
    $("avisoVagas").textContent = erro.message;
    $("tentarVagas").hidden = false;
  }
}

function formatarTelefone(valor) {
  const numeros = valor.replace(/\D/g, "").slice(0, 11);
  if (numeros.length <= 2) return numeros ? `(${numeros}` : "";
  const parte = numeros.slice(2);
  const divisao = numeros.length === 10 ? 4 : 5;
  return `(${numeros.slice(0, 2)}) ${parte.slice(0, divisao)}${parte.length > divisao ? `-${parte.slice(divisao)}` : ""}`;
}

$("telefone").addEventListener("input", evento => {
  evento.target.value = formatarTelefone(evento.target.value);
});
$("tabInscricao").addEventListener("click", () => selecionarAba(false));
$("tabPortaria").addEventListener("click", () => selecionarAba(true));
$("tentarVagas").addEventListener("click", atualizarVagas);

$("formInscricao").addEventListener("submit", async evento => {
  evento.preventDefault();
  const nome = $("nome").value.trim();
  const telefone = $("telefone").value.replace(/\D/g, "");
  const diaSelecionado = document.querySelector('input[name="dataEvento"]:checked:not(:disabled)');
  const dataEvento = diaSelecionado ? diaSelecionado.value : "";
  const autorizoWhatsapp = $("autorizoWhatsapp").checked;
  $("avisoInscricao").textContent = "";
  if (nome.length < 3 || /^[=+\-@]/.test(nome) || !/^\d{10,11}$/.test(telefone) || !dataEvento) {
    $("avisoInscricao").textContent = "Informe seu nome, telefone com DDD e data do evento.";
    return;
  }
  if (enviandoInscricao) return;
  enviandoInscricao = true;
  carregando($("btnSubmit"), true, "Reservando pulseira...");
  try {
    const resultado = await requisicao({ action: "register", nome, telefone, dataEvento, autorizoWhatsapp });
    $("confirmacaoTexto").textContent = `${nome}, sua pulseira para ${dataEvento} está reservada. Código: ${resultado.id}`;
    $("formInscricao").reset();
    $("confirmacao").showModal();
  } catch (erro) {
    $("avisoInscricao").textContent = erro.code === "NETWORK"
      ? `${erro.message} Confirme sua inscrição antes de tentar novamente.`
      : erro.message;
  } finally {
    enviandoInscricao = false;
    carregando($("btnSubmit"), false, "Garantir minha pulseira");
    await atualizarVagas();
  }
});
$("fecharModal").addEventListener("click", () => $("confirmacao").close());

$("formPin").addEventListener("submit", async evento => {
  evento.preventDefault();
  $("avisoPin").textContent = "";
  carregando($("btnPin"), true, "Verificando...");
  try {
    const resultado = await requisicao({ action: "login", pin: $("pin").value });
    sessionStorage.setItem(CHAVE_SESSAO, resultado.token);
    $("pin").value = "";
    mostrarPainel(true);
    await atualizarLista();
  } catch (erro) {
    $("avisoPin").textContent = erro.message;
  } finally {
    carregando($("btnPin"), false, "Acessar portaria");
  }
});

function expirarSessao(erro) {
  if (erro.code !== "UNAUTHORIZED") return false;
  sessionStorage.removeItem(CHAVE_SESSAO);
  inscritos = [];
  mostrarPainel(false);
  $("avisoPin").textContent = erro.message;
  return true;
}

async function atualizarLista() {
  const token = sessionStorage.getItem(CHAVE_SESSAO);
  if (!token) return;
  const sequencia = ++sequenciaLista;
  carregando($("atualizarLista"), true, "Atualizando...");
  $("avisoPortaria").textContent = "";
  try {
    const resultado = await requisicao({ action: "list", token });
    if (sequencia !== sequenciaLista || token !== sessionStorage.getItem(CHAVE_SESSAO)) return;
    if (!Array.isArray(resultado.inscritos)) throw new Error("Resposta da lista inválida.");
    inscritos = resultado.inscritos;
    renderizarLista();
  } catch (erro) {
    if (sequencia !== sequenciaLista || token !== sessionStorage.getItem(CHAVE_SESSAO)) return;
    if (!expirarSessao(erro)) $("avisoPortaria").textContent = erro.message;
  } finally {
    if (sequencia === sequenciaLista) carregando($("atualizarLista"), false, "Atualizar lista");
  }
}

function renderizarLista() {
  $("resumo").replaceChildren();
  for (const dia of ["19/12", "20/12"]) {
    const pessoas = inscritos.filter(item => item.dataEvento === dia);
    const entregues = pessoas.filter(item => item.status === "Entregue").length;
    const resumo = document.createElement("div");
    resumo.className = "summary-card";
    const titulo = document.createElement("strong");
    titulo.textContent = dia;
    resumo.append(titulo, document.createTextNode(`Inscritos: ${pessoas.length} · Entregues: ${entregues} · Pendentes: ${pessoas.length - entregues}`));
    $("resumo").append(resumo);
  }
  const termo = $("busca").value.trim().toLocaleLowerCase("pt-BR");
  const digitos = termo.replace(/\D/g, "");
  const filtrados = inscritos.filter(item =>
    (item.nome.toLocaleLowerCase("pt-BR").includes(termo) || (digitos && item.telefone.replace(/\D/g, "").includes(digitos))) &&
    (!$("filtroDia").value || item.dataEvento === $("filtroDia").value) &&
    (!$("filtroStatus").value || item.status === $("filtroStatus").value));
  $("lista").replaceChildren();
  if (!filtrados.length) {
    const vazio = document.createElement("p");
    vazio.className = "empty";
    vazio.textContent = "Nenhum inscrito encontrado.";
    $("lista").append(vazio);
  }
  for (const item of filtrados) {
    const entregue = item.status === "Entregue";
    const linha = document.createElement("article");
    linha.className = "person";
    const info = document.createElement("div");
    info.className = "person-info";
    const nome = document.createElement("strong");
    nome.textContent = item.nome;
    const detalhes = document.createElement("p");
    detalhes.textContent = `${item.dataEvento} · ${formatarTelefone(item.telefone)}`;
    const consentimento = document.createElement("p");
    consentimento.textContent = `Contato por WhatsApp: ${item.consentimentoWhatsapp || "Não informado"}`;
    const badge = document.createElement("span");
    badge.className = `badge${entregue ? " delivered" : ""}`;
    badge.textContent = item.status;
    info.append(nome, detalhes, consentimento, badge);
    const botao = document.createElement("button");
    botao.type = "button";
    botao.className = `action${entregue ? " undo" : ""}`;
    botao.textContent = entregue ? "Desfazer" : "Entregar pulseira";
    botao.disabled = alteracoesPendentes.has(item.id);
    botao.addEventListener("click", () => alterarStatus(item.id, entregue ? "Pendente" : "Entregue", botao));
    linha.append(info, botao);
    $("lista").append(linha);
  }
}

async function alterarStatus(id, novoStatus, botao) {
  if (alteracoesPendentes.has(id)) return;
  alteracoesPendentes.add(id);
  const token = sessionStorage.getItem(CHAVE_SESSAO);
  carregando(botao, true, "Salvando...");
  $("avisoPortaria").textContent = "";
  try {
    await requisicao({ action: "toggleStatus", token, id, novoStatus });
    if (token !== sessionStorage.getItem(CHAVE_SESSAO)) return;
    await atualizarLista();
  } catch (erro) {
    if (token !== sessionStorage.getItem(CHAVE_SESSAO)) return;
    if (!expirarSessao(erro)) $("avisoPortaria").textContent = `${erro.message} Atualize a lista para verificar o status.`;
  } finally {
    alteracoesPendentes.delete(id);
    carregando(botao, false, novoStatus === "Entregue" ? "Entregar pulseira" : "Desfazer");
    renderizarLista();
  }
}

for (const id of ["busca", "filtroDia", "filtroStatus"]) $(id).addEventListener("input", renderizarLista);
$("atualizarLista").addEventListener("click", atualizarLista);
$("sair").addEventListener("click", async () => {
  const token = sessionStorage.getItem(CHAVE_SESSAO);
  sessionStorage.removeItem(CHAVE_SESSAO);
  inscritos = [];
  ++sequenciaLista;
  carregando($("atualizarLista"), false, "Atualizar lista");
  mostrarPainel(false);
  $("avisoPin").textContent = "";
  try {
    await requisicao({ action: "logout", token });
  } catch (erro) {
    $("avisoPin").textContent = `Sessão removida deste dispositivo, mas não foi possível encerrá-la no servidor: ${erro.message}`;
  }
});

atualizarContagem();
setInterval(atualizarContagem, 1000);
atualizarVagas();
setInterval(() => {
  atualizarVagas();
  if (!$("portaria").hidden && sessionStorage.getItem(CHAVE_SESSAO)) atualizarLista();
}, 30000);
