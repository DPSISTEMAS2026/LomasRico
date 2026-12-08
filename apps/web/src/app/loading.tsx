export default function Loading() {
  return (
    <div className="min-h-screen flex flex-col bg-[#faf6f0]">
      {/* Header skeleton */}
      <div className="bg-[#fffdf9]/85 border-b border-orange-950/[0.06] px-4 md:px-6 py-3 md:py-4">
        <div className="max-w-7xl mx-auto flex justify-between items-center">
          <div className="flex items-center gap-3 md:gap-4">
            <div className="w-[50px] h-[50px] md:w-[70px] md:h-[70px] ui-skeleton rounded-2xl" />
            <div className="hidden sm:block space-y-2">
              <div className="h-6 w-32 ui-skeleton rounded" />
              <div className="h-3 w-24 ui-skeleton rounded" />
            </div>
          </div>
          <div className="flex items-center gap-3">
            <div className="h-9 w-24 ui-skeleton rounded-full" />
            <div className="h-8 w-8 ui-skeleton rounded-full" />
          </div>
        </div>
      </div>

      {/* Banner skeleton */}
      <div className="w-full aspect-[3/2] md:aspect-[3/1] ui-skeleton" />

      {/* Category grid skeleton */}
      <div className="max-w-7xl mx-auto px-4 md:px-6 py-7 w-full">
        <div className="flex flex-col items-center gap-2.5 mb-8">
          <div className="h-3 w-36 ui-skeleton rounded-full" />
          <div className="h-9 w-56 ui-skeleton rounded-2xl" />
        </div>
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3 sm:gap-4">
          {Array.from({ length: 8 }).map((_, i) => (
            <div key={i} className="aspect-square rounded-[1.6rem] ui-skeleton" />
          ))}
        </div>
      </div>
    </div>
  );
}
