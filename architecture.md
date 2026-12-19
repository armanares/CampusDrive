# CampusDrive architecture diagram

```mermaid
flowchart LR
  U[Student browser] --> F[React + Vite frontend\nVercel or Netlify]
  F --> A[Express REST API\nRender free service]
  A --> D[(Supabase Postgres\nTenant and file metadata)]
  A --> S[(Supabase Storage\nPrivate campusdrive-files bucket)]
  A --> L[Activity log\nTenant-scoped events]
```

Service models: CampusDrive is the SaaS application; Vercel/Netlify and Render provide PaaS; Supabase provides managed database and object storage. The API is stateless because persistent state is stored in Supabase and requests carry signed authentication tokens.
