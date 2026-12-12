import { errorJson, ownerLocale } from "@/lib/api";
import { t } from "@/lib/i18n";

export const dynamic = "force-dynamic";

const notFound = async () => {
  await ownerLocale();
  return errorJson(404, "not_found", t("Taková adresa v API není."));
};
export const GET = notFound;
export const POST = notFound;
export const PUT = notFound;
export const DELETE = notFound;
export const PATCH = notFound;
