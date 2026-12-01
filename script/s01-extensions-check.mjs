import fs from 'node:fs';
import { registerHooks } from 'node:module';
import { fileURLToPath } from 'node:url';

const repoRoot = new URL('../', import.meta.url);

function resolveTsCandidate(baseSpec, baseUrl) {
  const suffixes = /\.[a-z]+$/i.test(baseSpec) ? [''] : ['.ts', '/index.ts', '.js', ''];
  for (const suffix of suffixes) {
    const candidate = new URL(`${baseSpec}${suffix}`, baseUrl);
    if (fs.existsSync(fileURLToPath(candidate))) {
      return candidate.href;
    }
  }
  return null;
}

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === 'server-only') {
      return { shortCircuit: true, url: 'data:text/javascript,' };
    }
    if (specifier === 'next/server') {
      return {
        shortCircuit: true,
        url: 'data:text/javascript,export class NextResponse { static json(body, init) { return { body, init }; } }',
      };
    }
    if (context.parentURL && context.parentURL.includes('/node_modules/')) {
      return nextResolve(specifier, context);
    }
    if (specifier.startsWith('@/')) {
      const resolved = resolveTsCandidate(specifier.slice(2), repoRoot);
      if (resolved) return nextResolve(resolved, context);
    }
    if ((specifier.startsWith('./') || specifier.startsWith('../')) && context.parentURL) {
      const resolved = resolveTsCandidate(specifier, context.parentURL);
      if (resolved) return nextResolve(resolved, context);
    }
    return nextResolve(specifier, context);
  },
});

try {
  process.loadEnvFile('.env.local');
} catch {}

const {
  invokeExtensionCapability,
  seedDefaultW46Extensions,
  setAgentExtensionEnabledServer,
} = await import('../src/lib/swarmyExtensions.ts');

const agentKey = 'orchestrator';
const runId = `run_s01_e2e_${Date.now().toString(36)}`;

console.log('1) Registrando extensiones W46 en staging...');
await seedDefaultW46Extensions();

console.log('2) Habilitando ext-ivan-fs para el agente...');
await setAgentExtensionEnabledServer({ agentKey, extensionId: 'ext-ivan-fs', enabled: true });

console.log('3) Ejecutando herramienta real habilitada (fs_list) -> debe pasar y persistir en Runs...');
const okRes = await invokeExtensionCapability({
  agentKey,
  runId,
  extensionId: 'ext-ivan-fs',
  toolId: 'fs_list',
  args: { path: '.' },
});
console.log('Resultado OK:', JSON.stringify(okRes, null, 2));
if (!okRes.ok) throw new Error('FALLO: herramienta habilitada debió ejecutarse.');

console.log('4) Deshabilitando ext-ivan-fs e intentando invocar -> debe rechazarse...');
await setAgentExtensionEnabledServer({ agentKey, extensionId: 'ext-ivan-fs', enabled: false });
const disabledRes = await invokeExtensionCapability({
  agentKey,
  runId,
  extensionId: 'ext-ivan-fs',
  toolId: 'fs_list',
  args: { path: '.' },
});
console.log('Resultado deshabilitada:', JSON.stringify(disabledRes, null, 2));
if (disabledRes.ok) throw new Error('FALLO: herramienta deshabilitada debió rechazarse.');

console.log('5) Invocando desde otro workspace -> debe rechazarse por aislamiento...');
const crossWsRes = await invokeExtensionCapability({
  agentKey,
  runId,
  extensionId: 'ext-ivan-fs',
  toolId: 'fs_list',
  args: { path: '.' },
  workspaceIdOverride: 'ws_otro_cliente_no_autorizado',
});
console.log('Resultado otro workspace:', JSON.stringify(crossWsRes, null, 2));
if (crossWsRes.ok) throw new Error('FALLO: otro workspace debió rechazarse.');

console.log('\nPASS: Todos los criterios de aceptación S01 verificados correctamente.');