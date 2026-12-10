import type { Metadata } from "next";
import { BulkUpload } from "@/components/BulkUpload";

export const metadata: Metadata = { title: "Bulk upload to Etsy · Etsy Seller Tools" };

export default function UploadPage() {
  return <BulkUpload />;
}
