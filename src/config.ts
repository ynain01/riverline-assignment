export const config = {
  port: Number(process.env.PORT ?? 3000),
  mongoUri: process.env.MONGO_URI ?? "mongodb://localhost:27017",
  redisHost: process.env.REDIS_HOST ?? "localhost",
  redisPort: Number(process.env.REDIS_PORT ?? 6379),
  jwtSecret: process.env.JWT_SECRET ?? "dev-secret",
  tokenizationMasterKey:
    process.env.TOKENIZATION_MASTER_KEY ?? "dev-master-key-minimum-32-chars"
};
