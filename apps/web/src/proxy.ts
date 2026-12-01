import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { HOME_MARKDOWN_PATH } from "./lib/home-discovery";
import { prefersMarkdown } from "./lib/markdown-negotiation";

export function proxy(request: NextRequest) {
  const { pathname, search, searchParams } = request.nextUrl;

  if (pathname === "/") {
    if (
      (request.method === "GET" || request.method === "HEAD") &&
      !request.headers.has("rsc") &&
      prefersMarkdown(request.headers.get("accept"))
    ) {
      const destination = request.nextUrl.clone();
      destination.pathname = HOME_MARKDOWN_PATH;
      return NextResponse.rewrite(destination);
    }

    return NextResponse.next();
  }

  if (pathname === "/blog") {
    const rawPage = searchParams.get("page");
    if (!rawPage) {
      return NextResponse.next();
    }

    if (!/^\d+$/.test(rawPage)) {
      return NextResponse.next();
    }

    const parsedPage = Number(rawPage);
    if (!Number.isInteger(parsedPage) || parsedPage < 1) {
      return NextResponse.next();
    }

    const destination = request.nextUrl.clone();
    destination.pathname = parsedPage === 1 ? "/blog" : `/blog/page/${parsedPage}`;
    destination.search = "";
    return NextResponse.redirect(destination, 308);
  }

  const strapiUrl = process.env.STRAPI_URL?.trim() || "http://localhost:1337";
  const destination = new URL(`${pathname.replace("/cms-uploads", "/uploads")}${search}`, strapiUrl);
  return NextResponse.rewrite(destination);
}

export const config = {
  matcher: ["/", "/blog", "/cms-uploads/:path*"],
};
