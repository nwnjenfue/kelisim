/** Тестовый режим без ключа ЭЦП: только при разработке и только если включён явно. */
export function testSigningAllowed(): boolean {
  return process.env.EDS_MODE === 'test' && process.env.NODE_ENV !== 'production';
}
