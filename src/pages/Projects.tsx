import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import Seo from "@/components/Seo";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { getProjects } from "@/lib/projects-api";

const Projects = () => {
  const navigate = useNavigate();
  const { data: projects = [], isLoading, isError } = useQuery({
    queryKey: ["projects"],
    queryFn: getProjects,
  });

  const renderCard = (project: (typeof projects)[number]) => {
    const openProject = () => navigate(`/projekti/${project.slug}`);

    return (
      <Card
        key={project.slug}
        className="flex h-full cursor-pointer flex-col p-8 bg-card border-border"
        onClick={openProject}
      >
        <div className="mb-6 flex-grow">
          {project.imageData && (
            <img
              src={project.imageData}
              alt={project.title}
              className="mb-5 h-48 w-full rounded-md object-cover"
            />
          )}
          <h3 className="mb-4 text-2xl font-bold text-accent">{project.title}</h3>
          <p className="text-justify leading-relaxed text-muted-foreground">
            {project.shortDescription}
          </p>
          {project.dateText && (
            <div className="mt-5 space-y-2 text-sm">
              <p><span className="font-semibold text-foreground">Termin:</span> <span className="ml-2 text-muted-foreground">{project.dateText}{project.timeText ? `, ob ${project.timeText}` : ""}</span></p>
              {project.location && <p><span className="font-semibold text-foreground">Lokacija:</span> <span className="ml-2 text-muted-foreground">{project.location}</span></p>}
              {project.performers && <p><span className="font-semibold text-foreground">Izvajalci:</span> <span className="ml-2 text-muted-foreground">{project.performers}</span></p>}
              {project.fee && <p><span className="font-semibold text-foreground">Kotizacija:</span> <span className="ml-2 text-muted-foreground">{project.fee}</span></p>}
            </div>
          )}
        </div>
        <Button
          className="mt-auto w-full bg-accent text-accent-foreground hover:bg-accent/90"
          onClick={openProject}
        >
          {project.cta || (project.reservationEnabled ? "PRIJAVA NA IZOBRAŽEVANJE" : "VEČ O PROJEKTU")}
        </Button>
      </Card>
    );
  };

  const education = projects.filter((project) => project.category === "education");
  const research = projects.filter((project) => project.category === "research");

  return (
    <div className="min-h-screen py-20">
      <Seo
        title="Projekti"
        path="/projekti"
        description="Projekti in izobraževanja Nove akademije – zgodovinsko ozaveščena glasba, mentorstvo in raziskovanje."
      />
      <div className="container mx-auto px-4">
        <h1 className="mb-16 text-center text-5xl font-bold text-accent">
          PROJEKTI IN IZOBRAŽEVANJA
        </h1>

        <section className="mb-16">
          <h2 className="mb-8 text-4xl font-bold text-foreground">Programi in izobraževanja</h2>
          {isLoading && <p className="text-muted-foreground">Nalaganje izobraževanj …</p>}
          {isError && <p className="text-muted-foreground">Izobraževanj trenutno ni mogoče naložiti.</p>}
          {!isLoading && !isError && (
            <div className="grid items-stretch md:grid-cols-2 gap-6">
              {education.map(renderCard)}
            </div>
          )}
        </section>

        <section>
          <h2 className="mb-8 text-4xl font-bold text-foreground">Raziskovalni projekti</h2>
          <div className="grid items-stretch md:grid-cols-2 gap-6">
            {research.map(renderCard)}
          </div>
        </section>
      </div>
    </div>
  );
};

export default Projects;
