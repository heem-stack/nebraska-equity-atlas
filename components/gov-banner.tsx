export default function GovBanner() {
  return (
    <header className="gov-banner" role="banner">
      <div className="gov-banner__inner">
        <svg className="gov-banner__flag" aria-hidden="true" focusable="false" width="16" height="11" viewBox="0 0 16 11" xmlns="http://www.w3.org/2000/svg"><rect width="16" height="11" fill="#B22234"/><rect y="1.571" width="16" height="1.571" fill="#fff"/><rect y="4.714" width="16" height="1.571" fill="#fff"/><rect y="7.857" width="16" height="1.571" fill="#fff"/><rect width="6.857" height="5.5" fill="#3C3B6E"/></svg>
        <span>An official data tool of <strong><a href="https://www.pprpinnovations.com/" target="_blank" rel="noopener noreferrer">PPRP Innovations</a></strong> — Nebraska equity research portal</span>
      </div>
    </header>
  );
}
