/** Роли внутри организации и что им разрешено. */

export const ROLES = {
  DIRECTOR: 'Руководитель (подписант)',
  MANAGER: 'Специалист по закупкам / руководитель проекта',
  FOREMAN: 'Прораб / исполнитель работ',
  ACCOUNTANT: 'Бухгалтер',
  ACCEPTOR: 'Ответственный за приёмку',
  SUPERVISOR: 'Технический / авторский надзор',
} as const;
export type Role = keyof typeof ROLES;

export type Permission =
  | 'org.manage'
  | 'lot.manage'
  | 'application.manage'
  | 'contract.manage'
  | 'contract.sign'
  | 'schedule.manage'
  | 'progress.add'
  | 'progress.review'
  | 'act.manage'
  | 'act.review'
  | 'act.sign'
  | 'finance.manage'
  | 'document.upload';

const MATRIX: Record<Role, Permission[]> = {
  DIRECTOR: [
    'org.manage', 'lot.manage', 'application.manage', 'contract.manage', 'contract.sign',
    'schedule.manage', 'progress.add', 'progress.review', 'act.manage', 'act.review', 'act.sign',
    'finance.manage', 'document.upload',
  ],
  MANAGER: [
    'lot.manage', 'application.manage', 'contract.manage', 'schedule.manage',
    'progress.add', 'act.manage', 'document.upload',
  ],
  FOREMAN: ['progress.add', 'document.upload'],
  ACCOUNTANT: ['finance.manage', 'document.upload'],
  ACCEPTOR: ['act.review', 'document.upload'],
  SUPERVISOR: ['progress.review', 'document.upload'],
};

export const can = (role: Role, permission: Permission): boolean => MATRIX[role].includes(permission);
