const WEI_PER_ETH = 10n ** 18n;

/** Exact decimal ETH. BigInt throughout, so no wei is ever rounded away. */
export function formatEther(wei: bigint): string {
  const sign = wei < 0n ? '-' : '';
  const value = wei < 0n ? -wei : wei;
  const fraction = (value % WEI_PER_ETH).toString().padStart(18, '0').replace(/0+$/, '');
  return `${sign}${value / WEI_PER_ETH}${fraction ? `.${fraction}` : ''}`;
}
