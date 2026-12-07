import { Card } from "@/components/ui/card";

export default function HomePage() {
  return (
    <main className="mx-auto flex min-h-dvh max-w-2xl items-center px-6 py-16">
      <Card className="w-full gap-3 p-8 sm:p-12">
        <h1 className="text-4xl font-semibold tracking-tight">Skill Reader</h1>
        <p className="text-base leading-relaxed text-muted-foreground">
          可视化 Agent Skill 流程阅读器
        </p>
      </Card>
    </main>
  );
}
