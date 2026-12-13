export function TeamNavigation({ classroom = false, hashcash = false, integrated = false, onCurrent }: {
  classroom?: boolean; hashcash?: boolean; integrated?: boolean; onCurrent?: () => void;
}) {
  return (
    <nav className="team-navigation" aria-label="실습 모드">
      <a href="/">기초 실습</a>
      <a href="/?classroom=join" aria-current={classroom ? "page" : undefined}>공동 실습</a>
      <a href="/hashcash" aria-current={hashcash ? "page" : undefined}>넌스 찾기</a>
      <a href="/advanced" aria-label="통합 실습 베타" aria-current={integrated ? "page" : undefined}
        onClick={event => {
          if (integrated && onCurrent && event.button === 0 && !event.ctrlKey && !event.metaKey &&
              !event.shiftKey && !event.altKey) {
            event.preventDefault();
            onCurrent();
          }
        }}>
        통합 실습 <span className="integrated-tag">베타</span>
      </a>
    </nav>
  );
}
