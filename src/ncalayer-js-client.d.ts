// Типы только для той части клиента NCALayer, которую использует система.
declare module 'ncalayer-js-client' {
  export class NCALayerClient {
    static readonly basicsStorageAll: string[] | null;
    static readonly basicsCMSParamsAttached: object;
    static readonly basicsSignerAny: object;
    static readonly basicsSignerSignAny: object;
    constructor(url?: string);
    connect(): Promise<string>;
    basicsSignCMS(storages: string[] | null, data: string, signing: object, signer: object, locale?: string): Promise<string | string[]>;
  }
}
