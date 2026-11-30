export default function GradientBackdrop() {
  return (
    <div aria-hidden="true" className="vox-gradient pointer-events-none fixed inset-0 -z-10">
      <div className="vox-blob left-[-12%] top-[-14%] h-[46vh] w-[46vh] bg-[#7a1f5c]/70" />
      <div className="vox-blob left-[34%] top-[22%] h-[54vh] w-[54vh] bg-[#e62e5c]/50" />
      <div className="vox-blob bottom-[-18%] right-[-8%] h-[54vh] w-[54vh] bg-[#f7941d]/60" />
      <div className="vox-blob bottom-[6%] left-[8%] h-[32vh] w-[32vh] bg-[#d91e48]/40" />
    </div>
  );
}
