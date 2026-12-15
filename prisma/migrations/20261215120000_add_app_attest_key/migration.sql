CREATE TABLE "AppAttestKey" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "publicKey" TEXT NOT NULL,
    "signCount" INTEGER NOT NULL,
    "development" BOOLEAN NOT NULL
);
