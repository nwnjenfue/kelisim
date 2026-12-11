/** Статусы и разрешённые переходы. Любое изменение статуса проходит через assertTransition. */
import { AppError } from './errors';

export const LOT_STATUS = {
  DRAFT: 'Черновик',
  PUBLISHED: 'Приём заявок',
  AWARDED: 'Победитель определён',
  CANCELLED: 'Отменён',
} as const;

export const APPLICATION_STATUS = {
  SUBMITTED: 'Подана',
  WITHDRAWN: 'Отозвана',
  WON: 'Победитель',
  LOST: 'Не выбрана',
} as const;

export const CONTRACT_STATUS = {
  DRAFT: 'Проект договора',
  AWAITING_EXECUTOR: 'Ждёт подписи исполнителя',
  AWAITING_REGISTRATION: 'Регистрация в казначействе',
  ACTIVE: 'В работе',
  COMPLETED: 'Исполнен',
  TERMINATED: 'Расторгнут',
} as const;

export const ACT_STATUS = {
  DRAFT: 'Черновик',
  SENT: 'На подписи у заказчика',
  EXTENDED: 'Дополнительное изучение',
  SIGNED: 'Подписан',
  REJECTED: 'Мотивированный отказ',
  CANCELLED: 'Отменён',
} as const;

export const PROGRESS_STATUS = {
  SUBMITTED: 'На проверке надзора',
  ACCEPTED: 'Принято',
  REJECTED: 'Замечания',
} as const;

export type LotStatus = keyof typeof LOT_STATUS;
export type ApplicationStatus = keyof typeof APPLICATION_STATUS;
export type ContractStatus = keyof typeof CONTRACT_STATUS;
export type ActStatus = keyof typeof ACT_STATUS;
export type ProgressStatus = keyof typeof PROGRESS_STATUS;

const TRANSITIONS = {
  lot: {
    DRAFT: ['PUBLISHED', 'CANCELLED'],
    PUBLISHED: ['AWARDED', 'CANCELLED'],
    AWARDED: [],
    CANCELLED: [],
  },
  contract: {
    DRAFT: ['AWAITING_EXECUTOR'],
    AWAITING_EXECUTOR: ['AWAITING_REGISTRATION', 'ACTIVE'],
    AWAITING_REGISTRATION: ['ACTIVE'],
    ACTIVE: ['COMPLETED', 'TERMINATED'],
    COMPLETED: [],
    TERMINATED: [],
  },
  act: {
    DRAFT: ['SENT', 'CANCELLED'],
    SENT: ['EXTENDED', 'SIGNED', 'REJECTED'],
    EXTENDED: ['SIGNED', 'REJECTED'],
    SIGNED: [],
    REJECTED: [],
    CANCELLED: [],
  },
} as const;

export function canTransition(kind: keyof typeof TRANSITIONS, from: string, to: string): boolean {
  const table = TRANSITIONS[kind] as Record<string, readonly string[]>;
  return table[from]?.includes(to) ?? false;
}

export function assertTransition(kind: keyof typeof TRANSITIONS, from: string, to: string): void {
  if (!canTransition(kind, from, to)) {
    throw new AppError('Действие недоступно в текущем статусе. Обновите страницу.');
  }
}
