export interface GoogleAuthProvider { enabled: boolean; linked?: boolean; [key: string]: any }
export interface EmailAuthProvider { enabled: boolean; [key: string]: any }

export interface AuthProviders {
  registrationEnabled?: boolean;
  google?: GoogleAuthProvider;
  email?: EmailAuthProvider;
  passwordReset?: { enabled: boolean; [key: string]: unknown };
  [key: string]: any;
}

export type GoogleAuthIntent = 'login' | 'register' | 'link' | string;

export interface AuthStartResponse { url: string; state?: string; [key: string]: any }

export interface EmailRegistrationChallenge {
  challengeId: string;
  expiresAt: string;
  resendAfter: string;
  [key: string]: unknown;
}

export interface PasswordResetChallenge {
  challengeId: string;
  expiresAt: string;
  resendAfter: string;
  [key: string]: unknown;
}

export interface PasswordStatus {
  hasPassword: boolean;
  resetEnabled: boolean;
  email?: string;
  [key: string]: unknown;
}

export interface PasswordUpdateResult {
  ok: boolean;
  [key: string]: unknown;
}
