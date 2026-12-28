"use client";

import { styleClass } from "@/styles/classes";

import * as React from "react";
import { Moon, Sun } from "lucide-react";
import { useTheme } from "next-themes";

import { Button } from "@/components/ui/button";

export function ModeToggle() {
  const { setTheme, theme } = useTheme();
  const [mounted, setMounted] = React.useState(false);

  React.useEffect(() => {
    setMounted(true);
  }, []);

  if (!mounted) {
    return null;
  }

  return <ThemeButton onClick={() => setTheme(theme === "dark" ? "light" : "dark")} />;
}

export function ThemeButton({ onClick }: { onClick?: React.MouseEventHandler<HTMLButtonElement> }) {
  return (
    <Button variant="ghost" size="icon" data-toggle-theme="" onClick={onClick}>
      <Sun className={styleClass("componentsModeToggleStyle1")} />
      <Moon className={styleClass("componentsModeToggleStyle2")} />
      <span className={styleClass("componentsModeToggleStyle3")}>Toggle theme</span>
    </Button>
  );
}
