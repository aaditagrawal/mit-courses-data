import { getDegreeData } from "@/lib/degrees";
import { optionsResponse, apiError, apiSuccess } from "@/lib/api/response";

export const runtime = "edge";

interface Props {
  params: Promise<{ slug: string }>;
}

export async function GET(_request: Request, { params }: Props) {
  const { slug } = await params;
  const degree = getDegreeData(slug);

  if (!degree) {
    return apiError(`Degree not found: ${slug}`, "not_found", 404);
  }

  return apiSuccess({ slug, ...degree });
}

export async function OPTIONS() {
  return optionsResponse();
}
