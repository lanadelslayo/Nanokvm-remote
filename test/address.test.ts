import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseOrigin } from '../src/address.ts';

test('parses addresses', () => {
  const cases: [string, string | null][] = [
    [' KVM.example.com ', 'https://kvm.example.com'],
    ['https://kvm.example.com:443/#/auth/login', 'https://kvm.example.com'],
    ['http://192.168.1.20', 'http://192.168.1.20'],
    ['kvm.local:8443', 'https://kvm.local:8443'],
    ['https://user@evil.example', null],
    ['not an address', null],
    ['', null],
  ];
  for (const [input, expected] of cases) assert.equal(parseOrigin(input), expected, input);
});
