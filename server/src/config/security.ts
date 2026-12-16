const MIN_JWT_SECRET_LENGTH = 32;

export const getJwtSecret = (): string => {
  const secret = process.env.JWT_SECRET;

  if (!secret || secret.length < MIN_JWT_SECRET_LENGTH) {
    throw new Error(`JWT_SECRET must be configured with at least ${MIN_JWT_SECRET_LENGTH} characters`);
  }

  return secret;
};

export const validateSecurityConfig = (): void => {
  getJwtSecret();
};
