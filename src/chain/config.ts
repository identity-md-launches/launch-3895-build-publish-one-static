import { isZero, parseAddress, type Address } from './address.ts';

export const SEPOLIA_CHAIN_ID = 11155111;

export interface Deployment {
  chainId: typeof SEPOLIA_CHAIN_ID;
  address: Address;
  rpcUrl: string;
}

export type ConfigResult =
  | { status: 'configured'; deployment: Deployment }
  | { status: 'unconfigured'; problems: string[] };

function rpcProblem(value: string): string | null {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return 'rpcUrl is not a valid URL.';
  }
  if (value.trim() !== value) return 'rpcUrl has spaces around it.';
  if (url.protocol !== 'https:') return 'rpcUrl must start with https://.';
  if (url.username || url.password) return 'rpcUrl must not contain a username or password.';
  if (url.hash) return 'rpcUrl must not contain a # fragment.';
  return null;
}

/** Both values must be present and valid before anything is requested from a chain. */
export function parseConfig(value: unknown): ConfigResult {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return { status: 'unconfigured', problems: ['config.json must be a JSON object.'] };
  }
  const { chainId, contractAddress = null, rpcUrl = null } = value as Record<string, unknown>;
  const problems: string[] = [];
  if (chainId !== SEPOLIA_CHAIN_ID) problems.push(`chainId must be ${SEPOLIA_CHAIN_ID} (Sepolia).`);

  let address: Address | null = null;
  if (contractAddress === null) problems.push('contractAddress is not set.');
  else {
    address = parseAddress(contractAddress);
    if (!address) problems.push('contractAddress is not a valid address. Check its length and capitalization.');
    else if (isZero(address)) {
      address = null;
      problems.push('contractAddress is the zero address.');
    }
  }

  if (rpcUrl === null) problems.push('rpcUrl is not set.');
  else if (typeof rpcUrl !== 'string') problems.push('rpcUrl is not a valid URL.');
  else {
    const problem = rpcProblem(rpcUrl);
    if (problem) problems.push(problem);
  }

  if (problems.length > 0 || !address) return { status: 'unconfigured', problems };
  return { status: 'configured', deployment: { chainId: SEPOLIA_CHAIN_ID, address, rpcUrl: rpcUrl as string } };
}

/** Reads config.json from beside index.html, so a gateway subpath works. */
export async function loadConfig(fetchImpl: typeof fetch = fetch): Promise<ConfigResult> {
  try {
    const response = await fetchImpl('./config.json', { cache: 'no-cache', credentials: 'omit' });
    if (!response.ok) return { status: 'unconfigured', problems: [`config.json returned HTTP ${response.status}.`] };
    return parseConfig(await response.json());
  } catch {
    return { status: 'unconfigured', problems: ['config.json could not be read as JSON.'] };
  }
}
