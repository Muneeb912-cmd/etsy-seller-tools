import type { Metadata } from "next";
import { BulkUpload } from "@/components/BulkUpload";

export const metadata: Metadata = { title: "Bulk upload to Etsy · Trend Scout" };

export default function UploadPage() {
  return <BulkUpload />;
}
