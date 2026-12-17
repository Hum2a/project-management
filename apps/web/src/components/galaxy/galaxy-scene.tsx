import { Suspense, useEffect, useMemo } from "react";
import { Canvas, useThree } from "@react-three/fiber";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { useNavigate } from "react-router";
import type { AgentRow, ProjectRow } from "@/lib/types";
import { agentColor, agentLabel } from "@/lib/agents";

/**
 * Orbit controls straight from three/examples (PRJ-759): importing drei
 * for OrbitControls + Sphere pulled most of drei/three-stdlib into the
 * galaxy chunk. Plain mesh + sphereGeometry replaces drei's Sphere.
 */
function Controls() {
  const camera = useThree((state) => state.camera);
  const gl = useThree((state) => state.gl);
  const invalidate = useThree((state) => state.invalidate);
  useEffect(() => {
    const controls = new OrbitControls(camera, gl.domElement);
    controls.enablePan = false;
    const onChange = () => invalidate();
    controls.addEventListener("change", onChange);
    return () => {
      controls.removeEventListener("change", onChange);
      controls.dispose();
    };
  }, [camera, gl, invalidate]);
  return null;
}

export function GalaxyScene({ agents, projects }: { agents: AgentRow[]; projects: ProjectRow[] }) {
  const navigate = useNavigate();
  const nodes = useMemo(() => {
    const agentNodes = agents.map((agent, index) => ({
      id: agent.agentKey,
      kind: "agent" as const,
      position: [(index % 4) * 2.2 - 3, Math.floor(index / 4) * 1.5, 0] as [number, number, number],
      size: 0.25 + Math.min(0.75, agent.done / 120),
      color: agentColor(agent.agentKey),
      path: `/agents/${encodeURIComponent(agent.agentKey.replace(/^agent:/, ""))}`,
      label: agentLabel(agent.agentKey),
    }));
    const projectNodes = projects.slice(0, 10).map((project, index) => ({
      id: project.id,
      kind: "project" as const,
      position: [3 + (index % 3) * 1.4, -2 + Math.floor(index / 3) * 1.2, -1] as [number, number, number],
      size: 0.22 + Math.min(0.6, project.completedCount / 150),
      color: "#5bb89a",
      path: `/projects/${project.id}`,
      label: project.name ?? "Project",
    }));
    return [...agentNodes, ...projectNodes];
  }, [agents, projects]);

  return (
    <div className="h-[min(70vh,520px)] w-full overflow-hidden rounded-xl border">
      {/* Draw only on change (orbiting, data, resize), not 60 times a second while idle. */}
      <Canvas frameloop="demand" camera={{ position: [0, 0, 8], fov: 50 }}>
        <color attach="background" args={["#0c0c0f"]} />
        <ambientLight intensity={0.65} />
        <pointLight position={[6, 6, 6]} intensity={1.2} />
        <Suspense fallback={null}>
          {nodes.map((node) => (
            <mesh
              key={`${node.kind}-${node.id}`}
              position={node.position}
              onClick={() => navigate(node.path)}
              onPointerOver={(event) => {
                event.stopPropagation();
                document.body.style.cursor = "pointer";
              }}
              onPointerOut={() => {
                document.body.style.cursor = "default";
              }}
            >
              <sphereGeometry args={[node.size, 24, 24]} />
              <meshStandardMaterial color={node.color} />
            </mesh>
          ))}
        </Suspense>
        <Controls />
      </Canvas>
      <p className="sr-only">3D graph of agents and projects. Click a sphere to open it.</p>
    </div>
  );
}
