import { Card, Skeleton } from "@/components/ui";

export default function AppLoading() {
  return (
    <div className="space-y-5">
      <div className="space-y-2">
        <div className="cp-skeleton h-7 w-56 rounded-lg" />
        <div className="cp-skeleton h-4 w-96 max-w-full rounded-md" />
      </div>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <Card key={i}>
            <Skeleton lines={2} />
          </Card>
        ))}
      </div>
      <Card>
        <Skeleton lines={6} />
      </Card>
    </div>
  );
}
