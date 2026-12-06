/** Read-only identity cross-check; it never connects to Postgres or runs SQL. */
type JsonResponse = { ok: boolean; json: () => Promise<unknown> };
type ReadFetch = (url: string, options: RequestInit) => Promise<JsonResponse>;

export interface NeonPreflightInput {
  nodeEnv: string;
  apiKey: string;
  stagingProjectId: string;
  productionProjectId: string;
  endpointId: string;
  branchId: string;
  databaseName: string;
  databaseUrl: string;
}

const identifier = /^[a-z0-9-]{1,60}$/;
const databaseIdentifier = /^[a-zA-Z_][a-zA-Z0-9_]{0,62}$/;
const rejected = (): Error => new Error('Staging identity preflight failed.');

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw rejected();
  return value as Record<string, unknown>;
}

/** The production project ID requires independent human/provider verification. */
export async function verifyNeonPreflight(
  input: NeonPreflightInput,
  read: ReadFetch = fetch,
): Promise<void> {
  try {
    if (
      input.nodeEnv !== 'test' ||
      process.env.NODE_TLS_REJECT_UNAUTHORIZED === '0' ||
      !!process.env.NODE_EXTRA_CA_CERTS ||
      !input.apiKey ||
      ![
        input.stagingProjectId,
        input.productionProjectId,
        input.endpointId,
        input.branchId,
      ].every((v) => identifier.test(v)) ||
      input.stagingProjectId === input.productionProjectId ||
      !input.endpointId.startsWith('ep-') ||
      !databaseIdentifier.test(input.databaseName)
    )
      throw rejected();

    const database = new URL(input.databaseUrl);
    if (
      !['postgres:', 'postgresql:'].includes(database.protocol) ||
      !database.username ||
      (database.port && database.port !== '5432') ||
      decodeURIComponent(database.pathname) !== `/${input.databaseName}` ||
      !database.hostname.endsWith('.neon.tech') ||
      database.searchParams.getAll('sslmode').length !== 1 ||
      database.searchParams.get('sslmode') !== 'verify-full' ||
      [...database.searchParams.keys()].some(
        (key) => !['sslmode', 'schema'].includes(key),
      ) ||
      database.searchParams.getAll('schema').length > 1 ||
      (database.searchParams.has('schema') &&
        database.searchParams.get('schema') !== 'public') ||
      database.hash
    )
      throw rejected();

    const root = `https://console.neon.tech/api/v2/projects/${input.stagingProjectId}`;
    const get = async (url: string): Promise<Record<string, unknown>> => {
      const response = await read(url, {
        method: 'GET',
        headers: { Authorization: `Bearer ${input.apiKey}` },
        redirect: 'error',
        signal: AbortSignal.timeout(5000),
      });
      if (!response.ok) throw rejected();
      return object(await response.json());
    };
    const project = object((await get(root)).project);
    const branch = object(
      (await get(`${root}/branches/${input.branchId}`)).branch,
    );
    const endpoint = object(
      (await get(`${root}/endpoints/${input.endpointId}`)).endpoint,
    );
    const verifiedDatabase = object(
      (
        await get(
          `${root}/branches/${input.branchId}/databases/${input.databaseName}`,
        )
      ).database,
    );
    if (
      project.id !== input.stagingProjectId ||
      project.name !== 'minted-staging' ||
      branch.id !== input.branchId ||
      branch.project_id !== input.stagingProjectId ||
      endpoint.id !== input.endpointId ||
      endpoint.project_id !== input.stagingProjectId ||
      endpoint.branch_id !== input.branchId ||
      endpoint.type !== 'read_write' ||
      endpoint.disabled !== false ||
      endpoint.host !== database.hostname ||
      verifiedDatabase.name !== input.databaseName ||
      verifiedDatabase.branch_id !== input.branchId
    )
      throw rejected();
  } catch {
    // Do not log or propagate URLs, provider responses, keys or other input.
    throw rejected();
  }
}
