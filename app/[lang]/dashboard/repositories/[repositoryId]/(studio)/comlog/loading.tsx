// comlog 화면으로 옮기는 동안 바로 보이는 자리 (주소가 먼저 바뀌어 회차 칸이 누르자마자 열림)
export default function ComlogLoading() {
  return (
    <div
      aria-busy="true"
      className="flex flex-1 items-center justify-center py-20"
    >
      <span className="size-5 animate-spin rounded-full border-2 border-line border-t-ink-faint" />
    </div>
  );
}
