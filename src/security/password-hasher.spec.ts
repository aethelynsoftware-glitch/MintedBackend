import * as argon2 from 'argon2';
import { hashPassword } from './password-hasher';

describe('hashPassword', () => {
  it('creates an Argon2id hash that verifies against the original password', async () => {
    const hash = await hashPassword('minted-demo-password');

    expect(hash).toMatch(/^\$argon2id\$/);
    await expect(argon2.verify(hash, 'minted-demo-password')).resolves.toBe(
      true,
    );
    await expect(argon2.verify(hash, 'different-password')).resolves.toBe(
      false,
    );
  });
});
