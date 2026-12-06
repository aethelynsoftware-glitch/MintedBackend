import { NeonPreflightInput, verifyNeonPreflight } from './neon-preflight';

describe('read-only Neon staging identity preflight', () => {
  const input: NeonPreflightInput = {
    nodeEnv: 'test',
    apiKey: 'fixture-key',
    stagingProjectId: 'staging-fixture',
    productionProjectId: 'production-fixture',
    endpointId: 'ep-fixture',
    branchId: 'br-fixture',
    databaseName: 'minted_staging',
    databaseUrl:
      'postgresql://fixture@ep-fixture.region.aws.neon.tech/minted_staging?sslmode=verify-full&schema=public',
  };
  const data = {
    project: { id: input.stagingProjectId, name: 'minted-staging' },
    branch: { id: input.branchId, project_id: input.stagingProjectId },
    endpoint: {
      id: input.endpointId,
      project_id: input.stagingProjectId,
      branch_id: input.branchId,
      type: 'read_write',
      disabled: false,
      host: 'ep-fixture.region.aws.neon.tech',
    },
    database: { name: input.databaseName, branch_id: input.branchId },
  };
  const reader = (mutate: Record<string, unknown> = {}) =>
    jest.fn((url: string, options: RequestInit) => {
      expect(options.method).toBe('GET');
      expect(options.redirect).toBe('error');
      expect(url.startsWith('https://console.neon.tech/api/v2/projects/')).toBe(
        true,
      );
      const key = url.includes('/databases/')
        ? 'database'
        : url.includes('/endpoints/')
          ? 'endpoint'
          : url.includes('/branches/')
            ? 'branch'
            : 'project';
      return Promise.resolve({
        ok: true,
        json: () => Promise.resolve({ [key]: mutate[key] ?? data[key] }),
      });
    });

  it('checks the project, branch and exact endpoint without connecting to Postgres', async () => {
    const read = reader();
    await expect(verifyNeonPreflight(input, read)).resolves.toBeUndefined();
    expect(read).toHaveBeenCalledTimes(4);
  });

  it('rejects production, unsafe URLs and ambiguous connection parameters before API access', async () => {
    for (const change of [
      { nodeEnv: 'production' },
      { productionProjectId: input.stagingProjectId },
      { stagingProjectId: '../invalid' },
      { databaseUrl: input.databaseUrl.replace('verify-full', 'require') },
      { databaseUrl: `${input.databaseUrl}&host=other` },
      { databaseUrl: `${input.databaseUrl}&sslmode=disable` },
      { databaseUrl: input.databaseUrl.replace('minted_staging', 'other') },
    ]) {
      const read = reader();
      await expect(
        verifyNeonPreflight({ ...input, ...change }, read),
      ).rejects.toThrow('Staging identity preflight failed.');
      expect(read).not.toHaveBeenCalled();
    }
  });

  it('rejects mismatched project, branch or endpoint metadata with a sanitized error', async () => {
    for (const change of [
      { project: { ...data.project, name: 'other' } },
      { branch: { ...data.branch, project_id: input.productionProjectId } },
      { endpoint: { ...data.endpoint, host: 'other.region.aws.neon.tech' } },
      { endpoint: { ...data.endpoint, branch_id: 'br-other' } },
      { endpoint: { ...data.endpoint, type: 'read_only' } },
      { endpoint: { ...data.endpoint, disabled: true } },
      { database: { ...data.database, branch_id: 'br-other' } },
    ]) {
      await expect(verifyNeonPreflight(input, reader(change))).rejects.toThrow(
        'Staging identity preflight failed.',
      );
    }
  });

  it('rejects disabled TLS validation before any provider call', async () => {
    const previous = process.env.NODE_TLS_REJECT_UNAUTHORIZED;
    const read = reader();
    try {
      process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';
      await expect(verifyNeonPreflight(input, read)).rejects.toThrow(
        'Staging identity preflight failed.',
      );
      expect(read).not.toHaveBeenCalled();
    } finally {
      if (previous === undefined)
        delete process.env.NODE_TLS_REJECT_UNAUTHORIZED;
      else process.env.NODE_TLS_REJECT_UNAUTHORIZED = previous;
    }
  });
});
