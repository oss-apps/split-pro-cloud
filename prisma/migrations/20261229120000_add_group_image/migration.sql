-- AlterTable
ALTER TABLE "Group" ADD COLUMN "image" TEXT;

-- AlterTable
ALTER TABLE "ReceiptUpload" ADD COLUMN "kind" TEXT NOT NULL DEFAULT 'receipt';

-- CreateIndex
CREATE UNIQUE INDEX "Group_image_key" ON "Group"("image");
