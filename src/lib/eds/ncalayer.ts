'use client';

/**
 * Подписание ключом НУЦ РК через NCALayer на компьютере пользователя.
 * Ключ и пароль остаются в NCALayer: сайт получает только готовую CMS-подпись.
 */
export async function signWithNcaLayer(base64: string, purpose: 'auth' | 'sign'): Promise<string> {
  const { NCALayerClient } = await import('ncalayer-js-client');
  const client = new NCALayerClient();
  try {
    await client.connect();
  } catch {
    throw new Error('Не удалось подключиться к NCALayer. Запустите NCALayer (ncl.pki.gov.kz) и повторите.');
  }
  try {
    const cms = await client.basicsSignCMS(
      NCALayerClient.basicsStorageAll,
      base64,
      NCALayerClient.basicsCMSParamsAttached,
      purpose === 'auth' ? NCALayerClient.basicsSignerAny : NCALayerClient.basicsSignerSignAny,
    );
    return String(cms);
  } catch (e) {
    if (e && typeof e === 'object' && 'canceledByUser' in e && e.canceledByUser) throw new Error('Подписание отменено.');
    throw new Error('NCALayer не вернул подпись. Проверьте ключ и пароль.');
  }
}
