/**
 * I02 — Memoria conversacional y compactación acumulativa.
 *
 * Verificaciones específicas (sin correr toda la suite):
 *   1. selección por presupuesto de tokens, no por ventana fija;
 *   2. recuperación de los mensajes MÁS RECIENTES (no los primeros);
 *   3. cursor + CAS del resumen;
 *   4. aislamiento por organización / sesión / agente;
 *   5. compactación real con inferencia configurable (acumulativa);
 *   6. historial original intacto.
 *
 * Requisitos: dev server en :3000 y Convex dev desplegado.
 * Uso: node script/chat-memory-check.mjs [http://127.0.0.1:3000]
 */
import assert from 'node:assert/strict';
import { Wallet } from 'ethers';
import { ConvexHttpClient } from 'convex/browser';
import { anyApi } from 'convex/server';
import {
  buildCompactionPrompt,
  decideCompaction,
  estimateTokens,
  sanitizeSummary,
  selectRecentMessages,
  sumMessageTokens,
} from '../src/modules/memory/context.ts';
import { readMemoryConfig } from '../src/modules/memory/config.ts';

process.loadEnvFile?.('.env.local');

const BASE = (process.argv[2] || 'http://127.0.0.1:3000').replace(/\/$/, '');
const SECRET = process.env.CONVEX_SERVER_SECRET || '';
const convex = new ConvexHttpClient(process.env.NEXT_PUBLIC_CONVEX_URL || '');

const results = [];
const pass = (name, detail = '') => {
  results.push({ name, ok: true });
  console.log(`PASS  ${name}${detail ? ` — ${detail}` : ''}`);
};
const fail = (name, error) => {
  results.push({ name, ok: false });
  console.log(`FAIL  ${name} — ${error?.message ?? error}`);
};
const section = (title) => console.log(`\n── ${title} ${'─'.repeat(Math.max(0, 56 - title.length))}`);

function message(index, authorType, content) {
  return { _id: `m${index}`, authorType, authorId: authorType === 'human' ? 'user' : 'swarm-strategy', content, createdAt: new Date(Date.now() + index).toISOString() };
}

section('1. Selección por presupuesto de tokens');

try {
  const messages = Array.from({ length: 40 }, (_, i) =>
    message(i, i % 2 ? 'agent' : 'human', `Mensaje ${i + 1} con contenido de prueba suficiente.`)
  );
  const selection = selectRecentMessages(messages, 400, { maxMessageTokens: 4000 });
  assert.ok(selection.selected.length >= 2, 'debe conservar al menos 2');
  assert.ok(selection.omittedCount > 0, 'debe omitir los más antiguos');
  assert.equal(selection.selected.at(-1).content, messages.at(-1).content, 'el último debe estar');
  assert.ok(selection.usedTokens <= 400 || selection.selected.length === 2, 'respeta el presupuesto');
  pass('Ventana por presupuesto, no por N fijo', `${selection.selected.length} mensajes · ${selection.usedTokens} tokens`);
} catch (error) {
  fail('Ventana por presupuesto, no por N fijo', error);
}

try {
  const huge = message(1, 'human', 'x'.repeat(80_000));
  const selection = selectRecentMessages([huge], 100, { maxMessageTokens: 1000 });
  assert.equal(selection.selected.length, 1);
  assert.equal(selection.truncatedCount, 1);
  assert.ok(selection.selected[0].content.length < 80_000);
  assert.match(selection.selected[0].content, /historial/);
  pass('Solo se recorta un mensaje individual gigante');
} catch (error) {
  fail('Solo se recorta un mensaje individual gigante', error);
}

try {
  const config = readMemoryConfig({});
  const small = decideCompaction({ config, systemTokens: 1000, summaryTokens: 0, recentTokens: 500, unsummarizedTokens: 0, windowFull: false });
  assert.equal(small.needed, false);
  const big = decideCompaction({ config, systemTokens: 9000, summaryTokens: 500, recentTokens: 2000, unsummarizedTokens: 1200, windowFull: false });
  assert.equal(big.needed, true);
  assert.equal(big.reason, 'budget');
  pass('La compactación se activa por necesidad real');
} catch (error) {
  fail('La compactación se activa por necesidad real', error);
}

try {
  const prompt = buildCompactionPrompt({
    previousSummary: 'Resumen previo: decisión A.',
    messages: [message(1, 'human', 'DECISIÓN B: waitlist en abril.systems.'), message(2, 'agent', 'Resultado act_mx123.')],
    toolCalls: [{ tool: 'invoke_extension', ok: true, activityId: 'act_mx123', runId: 'run_abc' }],
    intentionsText: 'General: conseguir 100 en la waitlist.',
    summaryMaxTokens: 500,
    transcriptMaxTokens: 2000,
  });
  assert.match(prompt.system, /Decisiones y restricciones/);
  assert.match(prompt.system, /Resultados verificados/);
  assert.match(prompt.user, /Resumen previo/);
  assert.match(prompt.user, /act_mx123/);
  assert.match(prompt.user, /run_abc/);
  assert.match(prompt.user, /100 en la waitlist/);
  const cleaned = sanitizeSummary('Hola\n```tool\n{"tool":"x"}\n```\n## Decisiones\nA', 200);
  assert.doesNotMatch(cleaned, /```tool/);
  pass('Prompt acumulativo conserva decisiones, IDs e intenciones');
} catch (error) {
  fail('Prompt acumulativo conserva decisiones, IDs e intenciones', error);
}

// ── E2E con Convex + inferencia real ────────────────────────────────────────

function cookieOf(res) {
  const hit = (res.headers.getSetCookie?.() ?? []).find((value) => value.startsWith('ad_session='));
  return hit ? hit.split(';')[0] : null;
}
async function login(wallet) {
  const address = wallet.address.toLowerCase();
  const { message: nonce } = await (await fetch(`${BASE}/api/auth/nonce?address=${address}`)).json();
  const signature = await wallet.signMessage(nonce);
  const res = await fetch(`${BASE}/api/auth/session`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ message: nonce, signature, authProvider: 'injected' }),
  });
  assert.equal(res.status, 200, 'login falló');
  return cookieOf(res);
}
async function api(path, cookie, init = {}) {
  const res = await fetch(`${BASE}${path}`, {
    ...init,
    headers: { ...(cookie ? { cookie } : {}), ...(init.body ? { 'content-type': 'application/json' } : {}) },
  });
  return { status: res.status, body: await res.json().catch(() => ({})), cookie: cookieOf(res) };
}
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

let authCookie = null;
let chatId = null;
let organizationId = null;
let sessionId = null;
let otherSessionId = null;
let otherOrganizationId = null;
let messages = [];

section('2. Chat de agente con historial largo');

try {
  const wallet = Wallet.createRandom();
  let cookie = await login(wallet);
  const org = await api('/api/organizations', cookie, {
    method: 'POST',
    body: JSON.stringify({ name: `Memoria ${Date.now().toString(36)}` }),
  });
  assert.equal(org.status, 200);
  cookie = org.cookie || cookie;
  authCookie = cookie;
  organizationId = org.body.organization.organizationId;

  const session = await api('/api/orchestration/sessions/create', cookie, {
    method: 'POST',
    body: JSON.stringify({ name: 'Memoria conversacional' }),
  });
  assert.equal(session.status, 201);
  sessionId = session.body.sessionId;
  await api('/api/orchestration/agents/native', cookie, {
    method: 'POST',
    body: JSON.stringify({ sessionId, kind: 'orchestrator' }),
  });

  const chat = await convex.mutation(anyApi.serverAgentChats.getOrCreateAgentChatServer, {
    serverSecret: SECRET,
    sessionId,
    agentKey: 'swarm-strategy',
  });
  chatId = chat.chatId;
  assert.ok(chatId);

  const contents = [
    'DECISIÓN 1: la waitlist vivirá en abril.systems y el CTA será "Entrar a la waitlist".',
    'Restricción del usuario: no publicar nada sin aprobación humana.',
    'Referencia real: actividad act_mx123 y run run_abc del arnés marketing.',
    'El objetivo es conseguir 100 personas en la waitlist de Avril.',
    'Usaremos la auditoría de la landing como primer paso.',
  ];
  for (let i = 0; i < 30; i += 1) {
    const authorType = i % 2 === 0 ? 'human' : 'agent';
    const content = i < contents.length ? contents[i] : `Mensaje ${i + 1}: seguimiento de la conversación.`;
    if (authorType === 'human') {
      await convex.mutation(anyApi.serverChats.sendMessageServer, {
        chatId,
        content,
        serverSecret: SECRET,
      });
    } else {
      await convex.mutation(anyApi.serverChats.sendAgentMessageServer, {
        chatId,
        content,
        authorId: 'swarm-strategy',
        serverSecret: SECRET,
      });
    }
    if (i === 2) {
      await convex.mutation(anyApi.serverAgentChats.recordAgentToolCallServer, {
        serverSecret: SECRET,
        chatId,
        sessionId,
        agentKey: 'swarm-strategy',
        tool: 'invoke_extension',
        args: { extensionKey: 'web-fetch', toolId: 'fetch_url' },
        ok: true,
        activityId: 'act_mx123',
        runId: 'run_abc',
      });
    }
    await sleep(3);
  }

  const recent = await convex.query(anyApi.chatMemory.listRecentMessagesServer, {
    serverSecret: SECRET,
    chatId,
    limit: 10,
    organizationId,
    sessionId,
    agentKey: 'swarm-strategy',
  });
  assert.equal(recent.length, 10);
  assert.match(recent.at(-1).content, /Mensaje 30/);
  assert.match(recent[0].content, /Mensaje 21/);
  pass('Se recuperan los MÁS RECIENTES, no los primeros', `${recent[0].content.slice(0, 24)} … ${recent.at(-1).content.slice(0, 24)}`);

  const all = await convex.query(anyApi.serverChats.listMessagesServer, {
    serverSecret: SECRET,
    chatId,
  });
  messages = all;
  assert.equal(all.length, 30);
  assert.match(all[0].content, /DECISIÓN 1/);
  pass('Historial original completo (30 mensajes)', `${all[0]._id} … ${all.at(-1)._id}`);
} catch (error) {
  fail('Chat de agente con historial largo', error);
}

section('3. Compactación real acumulativa');

let first = null;
if (chatId) {
  try {
    const { compactChatMemory } = await import('../src/modules/memory/compactChat.ts');
    first = await compactChatMemory({
      chatId,
      previousSummary: null,
      previousCursor: null,
      previousCursorAt: null,
      previousMessageCount: 0,
      recentStartAt: messages[20].createdAt,
      intentions: { strategic: 'Conseguir 100 personas en la waitlist de Avril.' },
      scope: { organizationId, sessionId, agentKey: 'swarm-strategy' },
      config: { ...readMemoryConfig(), summaryMaxTokens: 500, compactionInputMaxTokens: 6000 },
    });
    assert.ok(first.ok, `compactación falló: ${first.reason} ${first.message ?? ''}`);
    assert.ok(first.summary.length > 80, 'resumen demasiado corto');
    assert.match(first.summary, /waitlist/i);
    assert.match(first.summary, /abril\.systems|act_mx123|100/i);
    assert.equal(first.cursorAt, messages[19].createdAt, 'cursor debe ser el mensaje 20');
    assert.equal(first.includedCount, 20);
    const memory = await convex.query(anyApi.chatMemory.getChatMemoryServer, {
      serverSecret: SECRET,
      chatId,
      organizationId,
      sessionId,
      agentKey: 'swarm-strategy',
    });
    assert.equal(memory.summary, first.summary);
    assert.equal(memory.summaryCursor, first.cursor);
    assert.equal(memory.summaryMessageCount, 20);
    pass('Primera compactación + cursor persistido', `${first.includedCount} mensajes · ${first.tokens} tokens`);
  } catch (error) {
    fail('Primera compactación + cursor persistido', error);
  }
} else {
  fail('Primera compactación + cursor persistido', new Error('sin chatId'));
}

section('4. CAS del cursor e aislamiento');

if (chatId && first?.ok) {
  try {
    const mismatch = await convex.mutation(anyApi.chatMemory.appendChatSummaryServer, {
      serverSecret: SECRET,
      chatId,
      summary: 'Resumen que no debe aplicarse',
      cursorMessageId: messages[24]._id,
      cursorAt: messages[24].createdAt,
      messageCount: 25,
      tokens: 5,
      expectedCursor: '',
      organizationId,
      sessionId,
      agentKey: 'swarm-strategy',
    });
    assert.equal(mismatch.ok, false);
    assert.equal(mismatch.reason, 'cursor_mismatch');
    pass('CAS rechaza una escritura con cursor viejo');
  } catch (error) {
    fail('CAS rechaza una escritura con cursor viejo', error);
  }

  try {
    await convex.query(anyApi.chatMemory.getChatMemoryServer, {
      serverSecret: SECRET,
      chatId,
      organizationId,
      sessionId,
      agentKey: 'marketing',
    });
    fail('Aislamiento por agente', new Error('debió rechazar otro agente'));
  } catch (error) {
    assert.match(String(error.message), /chat_agent_mismatch/);
    pass('Aislamiento por agente');
  }
}

section('5. Segunda compactación acumulativa');

let second = null;
if (chatId && first?.ok) {
  try {
    const { compactChatMemory } = await import('../src/modules/memory/compactChat.ts');
    second = await compactChatMemory({
      chatId,
      previousSummary: first.summary,
      previousCursor: first.cursor,
      previousCursorAt: first.cursorAt,
      previousMessageCount: first.messageCount,
      recentStartAt: messages[25].createdAt,
      intentions: { strategic: 'Conseguir 100 personas en la waitlist de Avril.' },
      scope: { organizationId, sessionId, agentKey: 'swarm-strategy' },
      config: { ...readMemoryConfig(), summaryMaxTokens: 500, compactionInputMaxTokens: 6000 },
    });
    assert.ok(second.ok, `compactación falló: ${second.reason} ${second.message ?? ''}`);
    assert.match(second.summary, /waitlist/i);
    assert.match(second.summary, /abril\.systems|CTA|100/i);
    assert.equal(second.cursorAt, messages[24].createdAt);
    assert.equal(second.messageCount, 25);
    const memory = await convex.query(anyApi.chatMemory.getChatMemoryServer, {
      serverSecret: SECRET,
      chatId,
      organizationId,
      sessionId,
      agentKey: 'swarm-strategy',
    });
    assert.equal(memory.summaryCursor, second.cursor);
    assert.equal(memory.summaryMessageCount, 25);
    pass('Compactación acumulativa conserva lo previo', `${second.includedCount} mensajes nuevos · ${second.tokens} tokens`);
  } catch (error) {
    fail('Compactación acumulativa conserva lo previo', error);
  }
}

section('6. Aislamiento por sesión y organización');

if (chatId) {
  try {
    const wallet2 = Wallet.createRandom();
    let cookie2 = await login(wallet2);
    const org2 = await api('/api/organizations', cookie2, {
      method: 'POST',
      body: JSON.stringify({ name: `Memoria otra ${Date.now().toString(36)}` }),
    });
    cookie2 = org2.cookie || cookie2;
    otherOrganizationId = org2.body.organization.organizationId;
    const session2 = await api('/api/orchestration/sessions/create', cookie2, {
      method: 'POST',
      body: JSON.stringify({ name: 'Otra sesión' }),
    });
    otherSessionId = session2.body.sessionId;

    try {
      await convex.query(anyApi.chatMemory.getChatMemoryServer, {
        serverSecret: SECRET,
        chatId,
        organizationId,
        sessionId: otherSessionId,
        agentKey: 'swarm-strategy',
      });
      fail('Aislamiento por sesión', new Error('debió rechazar otra sesión'));
    } catch (error) {
      assert.match(String(error.message), /chat_session_mismatch/);
      pass('Aislamiento por sesión');
    }

    try {
      await convex.query(anyApi.chatMemory.getChatMemoryServer, {
        serverSecret: SECRET,
        chatId,
        organizationId: otherOrganizationId,
        sessionId,
        agentKey: 'swarm-strategy',
      });
      fail('Aislamiento por organización', new Error('debió rechazar otra organización'));
    } catch (error) {
      assert.match(String(error.message), /chat_org_mismatch/);
      pass('Aislamiento por organización');
    }
  } catch (error) {
    fail('Aislamiento por sesión y organización', error);
  }
}

section('7. Historial intacto y ventana reciente');

if (chatId) {
  try {
    const count = await convex.query(anyApi.serverChats.getMessageCountServer, {
      serverSecret: SECRET,
      chatId,
    });
    assert.equal(count, 30);
    const recent = await convex.query(anyApi.chatMemory.listRecentMessagesServer, {
      serverSecret: SECRET,
      chatId,
      limit: 10,
      organizationId,
      sessionId,
      agentKey: 'swarm-strategy',
    });
    assert.equal(recent.length, 10);
    assert.match(recent.at(-1).content, /Mensaje 30/);
    const tokens = sumMessageTokens(messages);
    assert.ok(tokens > 0);
    pass('El historial no se borra y la ventana sigue siendo la reciente', `${count} mensajes · ${estimateTokens(messages.map((m) => m.content).join(''))} tokens`);
  } catch (error) {
    fail('El historial no se borra y la ventana sigue siendo la reciente', error);
  }
}


section('8. Ruta /api/chat/respond: compactación disparada por el turno');

if (chatId && authCookie) {
  try {
    const beforeMemory = await convex.query(anyApi.chatMemory.getChatMemoryServer, {
      serverSecret: SECRET,
      chatId,
      organizationId,
      sessionId,
      agentKey: 'swarm-strategy',
    });
    const beforeCount = await convex.query(anyApi.serverChats.getMessageCountServer, {
      serverSecret: SECRET,
      chatId,
    });

    // Mensajes largos para superar el presupuesto real de 12k tokens.
    const longText = 'Contexto de waitlist: '.padEnd(1800, 'detalle operativo verificable. ');
    for (let i = 0; i < 40; i += 1) {
      await convex.mutation(anyApi.serverChats.sendMessageServer, {
        chatId,
        content: `Mensaje largo ${i + 1}. ${longText}`,
        serverSecret: SECRET,
      });
      await sleep(2);
    }

    let response = null;
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      response = await api('/api/chat/respond', authCookie, {
        method: 'POST',
        body: JSON.stringify({
          sessionId,
          agentKey: 'swarm-strategy',
          message: 'En una frase, ¿cuál es la decisión vigente sobre la waitlist y qué actividad la respalda?',
        }),
      });
      if (response.status === 200) break;
      const transient = response.status === 502 && /429|overload|retry|timeout/i.test(JSON.stringify(response.body));
      if (!transient || attempt === 3) break;
      await sleep(4000 * attempt);
    }
    assert.equal(response.status, 200, JSON.stringify(response.body?.error ?? response.body).slice(0, 300));
    assert.match(String(response.body.reply ?? ''), /waitlist/i, 'la respuesta debe usar la memoria vigente');

    const afterMemory = await convex.query(anyApi.chatMemory.getChatMemoryServer, {
      serverSecret: SECRET,
      chatId,
      organizationId,
      sessionId,
      agentKey: 'swarm-strategy',
    });
    const afterCount = await convex.query(anyApi.serverChats.getMessageCountServer, {
      serverSecret: SECRET,
      chatId,
    });

    assert.ok(afterMemory.summary, 'el resumen debe existir');
    assert.ok(
      afterMemory.summaryMessageCount > beforeMemory.summaryMessageCount,
      `cursor sin avanzar (${beforeMemory.summaryMessageCount} -> ${afterMemory.summaryMessageCount})`
    );
    assert.notEqual(afterMemory.summaryCursor, beforeMemory.summaryCursor);
    assert.equal(afterCount, beforeCount + 42, 'deben persistirse 40 mensajes + user + agent');
    pass(
      'La ruta compacta por presupuesto y conserva el historial',
      `${beforeMemory.summaryMessageCount} → ${afterMemory.summaryMessageCount} mensajes cubiertos · ${readMemoryConfig().maxContextTokens} tokens de presupuesto`
    );
  } catch (error) {
    fail('La ruta compacta por presupuesto y conserva el historial', error);
  }
}


section('9. Chat de arquitecto: misma memoria, aislada por organización');

if (organizationId) {
  try {
    const architectChatId = await convex.mutation(anyApi.serverChats.createChatServer, {
      title: 'Memoria arquitecto',
      organizationId,
      serverSecret: SECRET,
    });
    for (let i = 0; i < 5; i += 1) {
      await convex.mutation(anyApi.serverChats.sendMessageServer, {
        chatId: architectChatId,
        content: `Mensaje arquitecto ${i + 1}`,
        serverSecret: SECRET,
      });
      await sleep(2);
    }
    const rows = await convex.query(anyApi.chatMemory.listRecentMessagesServer, {
      serverSecret: SECRET,
      chatId: architectChatId,
      limit: 3,
      organizationId,
    });
    assert.equal(rows.length, 3);
    assert.match(rows.at(-1).content, /Mensaje arquitecto 5/);
    const saved = await convex.mutation(anyApi.chatMemory.appendChatSummaryServer, {
      serverSecret: SECRET,
      chatId: architectChatId,
      summary: 'Resumen de arquitecto',
      cursorMessageId: rows.at(-1)._id,
      cursorAt: rows.at(-1).createdAt,
      messageCount: 5,
      tokens: 5,
      expectedCursor: '',
      organizationId,
    });
    assert.equal(saved.ok, true);
    const memory = await convex.query(anyApi.chatMemory.getChatMemoryServer, {
      serverSecret: SECRET,
      chatId: architectChatId,
      organizationId,
    });
    assert.equal(memory.kind, 'architect');
    assert.equal(memory.summary, 'Resumen de arquitecto');
    pass('Chat de arquitecto con resumen y cursor propios');

    try {
      await convex.query(anyApi.chatMemory.getChatMemoryServer, {
        serverSecret: SECRET,
        chatId: architectChatId,
        organizationId: otherOrganizationId,
      });
      fail('Aislamiento del chat de arquitecto', new Error('debió rechazar otra organización'));
    } catch (error) {
      assert.match(String(error.message), /chat_org_mismatch/);
      pass('Aislamiento del chat de arquitecto por organización');
    }
  } catch (error) {
    fail('Chat de arquitecto con resumen y cursor propios', error);
  }
}

const failures = results.filter((result) => !result.ok);
console.log(`\n${results.length - failures.length}/${results.length} comprobaciones en verde`);
if (chatId) console.log(`Sesión de prueba: ${sessionId} · chat ${chatId}`);
process.exit(failures.length === 0 ? 0 : 1);
