import { env } from '../../config/env.js';

type EmailServiceConfig = {
    baseUrl: string;
    apiKey: string;
};

type SendEmailInput = {
    app: string;
    to: string | string[];
    subject: string;
    templateType: 'simple' | 'welcome' | 'reset-password' | 'forgot-password' | 'otp';
    text?: string;
    link?: string;
    value?: string;
    from?: string;
};

export class EmailService {
    private config: EmailServiceConfig;

    constructor(config: EmailServiceConfig) {
        this.config = config;
    }

    async send(input: SendEmailInput): Promise<{ success: boolean; messageId?: string }> {
        const response = await fetch(`${this.config.baseUrl}/api/mail`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'x-api-key': this.config.apiKey,
            },
            body: JSON.stringify(input),
        });

        if (!response.ok) {
            const error = await response.json().catch(() => ({}));
            throw new Error(`Email service error: ${response.status} ${JSON.stringify(error)}`);
        }

        return response.json();
    }

    async sendAdminSetupEmail(email: string, setupLink: string): Promise<void> {
        await this.send({
            app: env.MAIL_APP,
            to: email,
            subject: 'Votre compte administrateur Facturly',
            templateType: 'welcome',
            text: 'Votre compte administrateur Facturly a été créé. Cliquez sur le lien ci-dessous pour choisir votre mot de passe (valable 72 heures). Sans cette étape, vous ne pourrez pas accéder au backoffice.',
            link: setupLink,
        });
    }

    async sendOwnerSetupEmail(email: string, organizationName: string, setupLink: string): Promise<void> {
        await this.send({
            app: env.MAIL_APP,
            to: email,
            subject: `Votre organisation ${organizationName} sur Facturly`,
            templateType: 'welcome',
            text: `Un compte propriétaire a été créé pour vous sur Facturly pour l'organisation ${organizationName}. Cliquez sur le lien ci-dessous pour choisir votre mot de passe (valable 72 heures).`,
            link: setupLink,
        });
    }

    async sendInvitationEmail(email: string, organizationName: string, inviteLink: string): Promise<void> {
        await this.send({
            app: env.MAIL_APP,
            to: email,
            subject: `Invitation à rejoindre ${organizationName} sur Facturly`,
            templateType: 'welcome',
            text: `Vous avez été invité à rejoindre l'organisation ${organizationName} sur Facturly. Cliquez sur le lien ci-dessous pour choisir votre mot de passe (valable 72 heures).`,
            link: inviteLink,
        });
    }

    async sendMfaCodeEmail(email: string, code: string): Promise<void> {
        await this.send({
            app: env.MAIL_APP,
            to: email,
            subject: `${code} est votre code de connexion Facturly`,
            templateType: 'otp',
            text: 'Saisissez ce code pour terminer votre connexion. Il est valable 10 minutes. Si vous n\'êtes pas à l\'origine de cette connexion, changez votre mot de passe.',
            value: code,
        });
    }

    async sendPasswordResetEmail(email: string, resetLink: string): Promise<void> {
        await this.send({
            app: env.MAIL_APP,
            to: email,
            subject: 'Réinitialisation de votre mot de passe — Facturly',
            templateType: 'forgot-password',
            text: 'Vous avez demandé la réinitialisation de votre mot de passe. Cliquez sur le lien ci-dessous pour en choisir un nouveau (valable 1 heure).',
            link: resetLink,
        });
    }
}

let emailServiceInstance: EmailService | null = null;

export const getEmailService = (): EmailService | null => {
    if (!env.MAIL_SERVICE_URL || !env.MAIL_API_KEY) {
        return null;
    }
    if (!emailServiceInstance) {
        emailServiceInstance = new EmailService({
            baseUrl: env.MAIL_SERVICE_URL,
            apiKey: env.MAIL_API_KEY,
        });
    }
    return emailServiceInstance;
};
