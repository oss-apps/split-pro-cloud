-- CreateTable
CREATE TABLE "ReceiptUpload" (
    "id" SERIAL NOT NULL,
    "userId" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ReceiptUpload_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ReceiptUpload_userId_createdAt_idx" ON "ReceiptUpload"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "ReceiptUpload_createdAt_idx" ON "ReceiptUpload"("createdAt");
