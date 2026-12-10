/**
 * Flujo 01: destino tras el login.
 * /home por defecto, enlaces profundos respetados, returnTo solo si es relativo.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { resolvePostLoginTarget } from '../src/lib/postLoginTarget.ts';

function withLocation(pathname, search = '') {
  globalThis.window = { location: { pathname, search } };
}

test('sin contexto, el destino es /home', () => {
  delete globalThis.window;
  assert.equal(resolvePostLoginTarget(), '/home');
});

test('login desde la landing va a /home', () => {
  withLocation('/', '');
  assert.equal(resolvePostLoginTarget(), '/home');
});

test('login desde /home se queda en /home', () => {
  withLocation('/home', '');
  assert.equal(resolvePostLoginTarget(), '/home');
});

test('un enlace profundo autenticado se respeta', () => {
  withLocation('/agents/office', '?sessionId=abc');
  assert.equal(resolvePostLoginTarget(), '/agents/office?sessionId=abc');
  withLocation('/chats', '');
  assert.equal(resolvePostLoginTarget(), '/chats');
});

test('returnTo relativo manda (invitaciones)', () => {
  withLocation('/home', '?returnTo=%2Fjoin%2Ftok123');
  assert.equal(resolvePostLoginTarget(), '/join/tok123');
});

test('returnTo absoluto o protocol-relative se ignora', () => {
  withLocation('/home', '?returnTo=https%3A%2F%2Fevil.example');
  assert.equal(resolvePostLoginTarget(), '/home');
  withLocation('/home', '?returnTo=%2F%2Fevil.example');
  assert.equal(resolvePostLoginTarget(), '/home');
});
