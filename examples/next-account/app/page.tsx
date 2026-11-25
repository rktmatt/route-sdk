export default function Home() {
  return (
    <section className="surface">
      <h1>Welcome back</h1>
      <p>
        Ask an agent to rename you, change your notifications or your password. It finds what this app can do through{" "}
        <code>window.routeSdk</code>, not by clicking around.
      </p>
      <p className="muted">
        Try <code>await routeSdk.discover()</code> in the console.
      </p>
    </section>
  )
}
