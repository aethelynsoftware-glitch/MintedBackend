import { CsrfService } from './csrf.service';

process.env.DATABASE_URL ??=
  'postgresql://minted:secret@localhost:5432/minted_test';
process.env.JWT_SECRET ??=
  'test-csrf-secret-with-more-than-thirty-two-characters';
process.env.CORS_ORIGIN ??= 'http://localhost:5173';

describe('CsrfService', () => {
  const service = new CsrfService();

  it('validates a CSRF token only for the refresh-token family it is bound to', () => {
    const token = service.createToken('family-a');

    expect(service.isValid(token, token, 'family-a')).toBe(true);
    expect(service.isValid(token, token, 'family-b')).toBe(false);
    expect(service.isValid(token, token, null)).toBe(false);
  });

  it('accepts pre-authentication CSRF tokens only without a session binding', () => {
    const token = service.createToken();

    expect(service.isValid(token, token)).toBe(true);
    expect(service.isValid(token, token, 'family-a')).toBe(false);
    expect(service.isValid(token, `${token}tampered`)).toBe(false);
  });
});
