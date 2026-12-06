export interface Identity {
  issuer: string;
  subject: string;
  expiresAt: number;
}
export interface IdentityProvider {
  start(
    providerId: string,
    codeChallenge: string,
  ): Promise<{ authorizationUrl: string; ticket: string; state: string }>;
  complete(input: { ticket: string; state: string; verifier: string; code: string }): Promise<Identity>;
  deviceStart(providerId: string): Promise<{
    ticket: string;
    deviceCode: string;
    userCode: string;
    verificationUri: string;
    verificationUriComplete?: string;
    expiresIn: number;
    interval: number;
  }>;
  devicePoll(ticket: string, deviceCode: string): Promise<Identity>;
  workload(issuer: string, audience: string, token: string): Promise<Identity>;
}
