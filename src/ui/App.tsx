export default function App() {
  return (
    <>
      <a className="skip-link" href="#main-content">
        Pular para o conteúdo principal
      </a>
      <header>Millani Artes</header>
      <main id="main-content" tabIndex={-1}>
        <h1>Millani Artes</h1>
        <p>Aplicativo local em construção.</p>
      </main>
    </>
  );
}
