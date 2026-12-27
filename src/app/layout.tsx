import { styleClass } from "@/styles/classes";
import { cn } from "@/lib/utils";
import { getAllCourseSummaries } from "@/lib/courses";
import { getAllDegreeSummaries } from "@/lib/degrees";
import { GlobalLayout } from "@/components/GlobalLayout";
import type { Metadata } from "next";
import { Instrument_Sans } from "next/font/google";
import "@fontsource/commit-mono/latin-400.css";
import "./globals.css";
import { ThemeProvider } from "@/components/theme-provider";

const instrumentSans = Instrument_Sans({
  variable: "--font-sans",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "MIT Manipal Courses",
  description: "Course browser for MIT Manipal Academic Year 2025-2026",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  // Summaries only: this crosses into a client component, so every field here
  // is serialised into the RSC payload of every route in the app.
  const courses = getAllCourseSummaries();
  const degrees = getAllDegreeSummaries();

  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script defer src="https://stat.sys256.com/script.js"></script>
      </head>
      <body className={cn(instrumentSans.variable, styleClass("appLayoutStyle1"))}>
        <ThemeProvider
          attribute="class"
          defaultTheme="system"
          enableSystem
          disableTransitionOnChange
        >
          <GlobalLayout courses={courses} degrees={degrees}>
            {children}
          </GlobalLayout>
        </ThemeProvider>
      </body>
    </html>
  );
}
