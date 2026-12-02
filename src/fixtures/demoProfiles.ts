import { getConfig } from '../config.ts';
import type { NormalizedDataset } from '../types.ts';

export interface DemoProfileSummary {
  id: 'established' | 'early_career' | 'sparse';
  name: string;
  affiliation: string;
  badge: string;
  description: string;
  defaultYear: number;
  expectedCardRange: string;
}

export const DEMO_PROFILE_SUMMARIES: DemoProfileSummary[] = [
  {
    id: 'established',
    name: 'Dr. Elena Vance (Synthetic Demo)',
    affiliation: 'Institute for Computational Molecular Design (Synthetic Fixture)',
    badge: 'Established Researcher · Full Arc',
    description:
      'Popular older catalog, a 2018 sleeper-hit resurgence, method adoption in autonomous polymer synthesis, an unexpected crossover into archaeometry, a 5-year coauthor reunion, and 3 new-work themes.',
    defaultYear: 2025,
    expectedCardRange: '9–10 cards',
  },
  {
    id: 'early_career',
    name: 'Dr. Mateo Silva (Synthetic Demo)',
    affiliation: 'Civic Accessibility & Interaction Lab (Synthetic Fixture)',
    badge: 'Early-Career Researcher · Focused Themes',
    description:
      'Small publication list with 2 new works in the target year ("Your year in two ideas"), an open-source tactile benchmark adoption passage, and new collaborators.',
    defaultYear: 2025,
    expectedCardRange: '6–7 cards',
  },
  {
    id: 'sparse',
    name: 'Jordan Chen (Synthetic Demo)',
    affiliation: 'Independent Cryptography Group (Synthetic Fixture)',
    badge: 'Sparse Profile · Honest Boundaries',
    description:
      'Minimal profile with 1 new paper (missing abstract), 2 citations, 1 excluded unknown-year record, and a "discussed-only" passage—demonstrating zero filler and transparent coverage notes.',
    defaultYear: 2025,
    expectedCardRange: '3 cards (no padding)',
  },
];

export function buildDemoDataset(
  demoId: 'established' | 'early_career' | 'sparse',
  requestedYear?: number
): {
  dataset: NormalizedDataset;
  demoLabel: string;
  prerecordedLlmJson: string;
} {
  const cfg = getConfig();
  const Y = requestedYear || 2025;
  const isCurrentYear = Y === cfg.currentCalendarYear;
  const cutoff = '2026-11-12T09:00:00Z';

  if (demoId === 'established') {
    const dataset: NormalizedDataset = {
      researcher: {
        id: 'res_demo_vance',
        name: 'Dr. Elena Vance',
        affiliation: 'Institute for Computational Molecular Design (Synthetic Demo Fixture)',
        submittedUrl: 'https://www.semanticscholar.org/author/Elena-Vance/1000001',
        canonicalUrl: 'https://www.semanticscholar.org/author/1000001',
        semanticScholarAuthorId: '1000001',
        interests: [
          'Geometric Deep Learning',
          'Protein Interaction Networks',
          'Equivariant Message Passing',
        ],
        isDemo: true,
      },
      targetYear: Y,
      isCurrentYear,
      retrievalCutoff: cutoff,
      excludedUnknownYearCitations: 1,
      paginationTruncated: false,
      inspectedPapersCount: 8,
      totalProfilePapersCount: 8,
      coverageWarnings: [
        'SYNTHETIC DEMO FIXTURE: All papers, counts, and citation passages in this demo are synthetic examples for offline evaluation.',
        `1 citing record with an unparseable publication year was excluded from ${Y} totals.`,
      ],
      dataSources: [
        {
          provider: 'Synthetic Demo Fixture (Semantic Scholar Academic Graph Path)',
          role: 'Primary publication list, abstracts, citation contexts & annual citing works',
          status: 'used',
          note: 'Synthetic fixture exercising the Semantic Scholar normalization, metric, and validation pipeline.',
        },
        {
          provider: 'Synthetic Demo Fixture (OpenAlex Geography Path)',
          role: 'Synthetic citing-author institutional countries',
          status: 'used',
          note: 'Synthetic affiliation country metadata clearly labeled as fixture data.',
        },
      ],
      works: [
        // Researcher works
        {
          id: 'rw_vance_2019_gnn',
          providerIds: { scholarCitationId: 'vance:2019', semanticScholarId: 's2_vance_2019' },
          title: 'Equivariant Message Passing on Multiscale Protein Interaction Graphs',
          normalizedTitle: 'equivariant message passing on multiscale protein interaction graphs',
          authors: ['Elena Vance', 'Tariq Okafor', 'Min-Jae Park'],
          authorCountries: ['United States'],
          publicationYear: Y - 6,
          venue: 'Journal of Computational Structural Biology (Synthetic)',
          doi: '10.1000/synth.vance.2019',
          abstract:
            'We introduce an SE(3)-equivariant message-passing layer with sparse neighborhood pruning for multiscale protein-protein interaction surfaces.',
          topics: ['Computational Biology', 'Graph Neural Networks', 'Structural Bioinformatics'],
          sourceLinks: [
            {
              provider: 'demo_fixture',
              url: 'https://www.semanticscholar.org/paper/rw_vance_2019_gnn',
              label: 'Synthetic Semantic Scholar Record',
            },
          ],
          lifetimeCitations: 142,
          annualCountsByYear: {
            [Y - 5]: 14,
            [Y - 4]: 22,
            [Y - 3]: 25,
            [Y - 2]: 24,
            [Y - 1]: 21,
            [Y]: 9,
          },
          isResearcherWork: true,
          deduplicatedFrom: [],
          matchConfidence: 'primary',
        },
        {
          id: 'rw_vance_2018_spectral',
          providerIds: { scholarCitationId: 'vance:2018', semanticScholarId: 's2_vance_2018' },
          title: 'Spectral Diffusion Kernels for Noisy Manifold Reconstruction',
          normalizedTitle: 'spectral diffusion kernels for noisy manifold reconstruction',
          authors: ['Elena Vance', 'Tariq Okafor'],
          authorCountries: ['United States'],
          publicationYear: Y - 7,
          venue: 'Foundations of Geometric Learning (Synthetic)',
          doi: '10.1000/synth.vance.2018',
          abstract:
            'We derive heat-kernel spectral diffusion operators that recover low-dimensional manifolds from heavily corrupted point clouds.',
          topics: ['Geometric Deep Learning', 'Spectral Graph Theory'],
          sourceLinks: [
            {
              provider: 'demo_fixture',
              url: 'https://www.semanticscholar.org/paper/rw_vance_2018_spectral',
              label: 'Synthetic Semantic Scholar Record',
            },
          ],
          lifetimeCitations: 48,
          annualCountsByYear: {
            [Y - 5]: 5,
            [Y - 4]: 4,
            [Y - 3]: 3,
            [Y - 2]: 1,
            [Y - 1]: 2,
            [Y]: 7,
          },
          isResearcherWork: true,
          deduplicatedFrom: [],
          matchConfidence: 'primary',
        },
        {
          id: 'rw_vance_2020_reunion_base',
          providerIds: { scholarCitationId: 'vance:2020' },
          title: 'Constrained Energy Landscapes in Allosteric Pocket Prediction',
          normalizedTitle: 'constrained energy landscapes in allosteric pocket prediction',
          authors: ['Elena Vance', 'Sora Takahashi'],
          authorCountries: ['United States', 'Japan'],
          publicationYear: Y - 5,
          venue: 'BioMolecular Modeling Letters (Synthetic)',
          doi: '10.1000/synth.vance.2020',
          abstract:
            'Energy-constrained conformational sampling for cryptic allosteric binding pockets.',
          topics: ['Computational Biology', 'Molecular Dynamics'],
          sourceLinks: [
            {
              provider: 'demo_fixture',
              url: 'https://www.semanticscholar.org/paper/rw_vance_2020_reunion_base',
              label: 'Synthetic Semantic Scholar Record',
            },
          ],
          lifetimeCitations: 31,
          annualCountsByYear: {
            [Y - 4]: 5,
            [Y - 3]: 6,
            [Y - 2]: 5,
            [Y - 1]: 4,
            [Y]: 3,
          },
          isResearcherWork: true,
          deduplicatedFrom: [],
          matchConfidence: 'primary',
        },
        {
          id: 'rw_vance_2025_allostery',
          providerIds: { scholarCitationId: 'vance:2025a' },
          title: 'Dynamic Allostery Under Cryo-EM Ensembles: A Unified Spectral Approach',
          normalizedTitle: 'dynamic allostery under cryo em ensembles a unified spectral approach',
          authors: ['Elena Vance', 'Sora Takahashi', 'Lucas Meyer'],
          authorCountries: ['United States', 'Japan', 'Switzerland'],
          publicationYear: Y,
          venue: 'Nature Computational Science (Synthetic Fixture)',
          doi: '10.1000/synth.vance.2025a',
          abstract:
            'By uniting spectral manifold diffusion with cryo-EM conformational ensembles, we resolve millisecond allosteric transition pathways across heterogeneous protein complexes.',
          topics: ['Cryo-EM Reconstruction', 'Computational Biology', 'Spectral Graph Theory'],
          sourceLinks: [
            {
              provider: 'demo_fixture',
              url: 'https://www.semanticscholar.org/paper/rw_vance_2025_allostery',
              label: 'Synthetic Semantic Scholar Record',
            },
          ],
          lifetimeCitations: 3,
          annualCountsByYear: { [Y]: 3 },
          isResearcherWork: true,
          deduplicatedFrom: [],
          matchConfidence: 'primary',
        },
        {
          id: 'rw_vance_2025_pocket_flow',
          providerIds: { scholarCitationId: 'vance:2025b' },
          title: 'Flow-Matched Ligand Docking: Fast Equivariant Refinement at Scale',
          normalizedTitle: 'flow matched ligand docking fast equivariant refinement at scale',
          authors: ['Elena Vance', 'Amira Haddad'],
          authorCountries: ['United States'],
          publicationYear: Y,
          venue: 'ICML Workshop on Generative Biology (Synthetic Fixture)',
          doi: '10.1000/synth.vance.2025b',
          abstract:
            'We formulate flexible receptor-ligand docking as conditional Riemannian flow matching over SE(3) torsion coordinates, cutting inference latency by an order of magnitude.',
          topics: ['Generative Flow Matching', 'Drug Discovery', 'Geometric Deep Learning'],
          sourceLinks: [
            {
              provider: 'demo_fixture',
              url: 'https://www.semanticscholar.org/paper/rw_vance_2025_pocket_flow',
              label: 'Synthetic Semantic Scholar Record',
            },
          ],
          lifetimeCitations: 1,
          annualCountsByYear: { [Y]: 1 },
          isResearcherWork: true,
          deduplicatedFrom: [],
          matchConfidence: 'primary',
        },
        {
          id: 'rw_vance_2025_benchmark',
          providerIds: { scholarCitationId: 'vance:2025c' },
          title: 'OpenBind-3D: Uncertainty-Calibrated Splits for Covalent Inhibitor Design',
          normalizedTitle: 'openbind 3d uncertainty calibrated splits for covalent inhibitor design',
          authors: ['Elena Vance', 'Lucas Meyer', 'Priya Nair'],
          authorCountries: ['United States', 'Switzerland'],
          publicationYear: Y,
          venue: 'NeurIPS Datasets & Benchmarks (Synthetic Fixture)',
          doi: '10.1000/synth.vance.2025c',
          abstract:
            'We release OpenBind-3D, an open benchmark of 48,000 covalent complex structures paired with out-of-distribution scaffold splits and conformal uncertainty metrics.',
          topics: ['Uncertainty Calibration', 'Benchmark Datasets', 'Drug Discovery'],
          sourceLinks: [
            {
              provider: 'demo_fixture',
              url: 'https://www.semanticscholar.org/paper/rw_vance_2025_benchmark',
              label: 'Synthetic Semantic Scholar Record',
            },
          ],
          lifetimeCitations: 1,
          annualCountsByYear: { [Y]: 1 },
          isResearcherWork: true,
          deduplicatedFrom: [],
          matchConfidence: 'primary',
        },

        // Qualifying Citing Works in Y (12 distinct citing works creating 18 citation links in Y)
        {
          id: 'cw_robotics_polymer_2025',
          providerIds: { semanticScholarId: 's2_cw_1', openAlexId: 'https://openalex.org/W_SYNTH_1' },
          title: 'Closed-Loop Autonomous Polymer Synthesis with Graph Kernel Surrogates',
          normalizedTitle: 'closed loop autonomous polymer synthesis with graph kernel surrogates',
          authors: ['Henrik Lindqvist', 'Mei-Ling Zhou'],
          authorCountries: ['Sweden', 'Singapore'],
          publicationYear: Y,
          venue: 'Autonomous Materials Discovery (Synthetic Fixture)',
          doi: '10.1000/synth.citing.2025.1',
          abstract: null,
          topics: ['Autonomous Materials Engineering', 'Robotics', 'Polymer Chemistry'],
          sourceLinks: [
            {
              provider: 'demo_fixture',
              url: 'https://www.semanticscholar.org/paper/DEMO_CW_1',
              label: 'Synthetic Citing Record',
            },
          ],
          lifetimeCitations: 4,
          isResearcherWork: false,
          deduplicatedFrom: [],
          matchConfidence: 'exact_doi',
        },
        {
          id: 'cw_fresco_archaeometry_2025',
          providerIds: { semanticScholarId: 's2_cw_2', openAlexId: 'https://openalex.org/W_SYNTH_2' },
          title: 'Non-Invasive Hyperspectral Recovery of Subsurface Fresco Pigments',
          normalizedTitle: 'non invasive hyperspectral recovery of subsurface fresco pigments',
          authors: ['Chiara Rossi', 'Matteo Conti'],
          authorCountries: ['Italy'],
          publicationYear: Y,
          venue: 'Journal of Cultural Heritage & Archaeometry (Synthetic Fixture)',
          doi: '10.1000/synth.citing.2025.2',
          abstract: null,
          topics: ['Cultural Heritage Conservation', 'Archaeometry', 'Hyperspectral Imaging'],
          sourceLinks: [
            {
              provider: 'demo_fixture',
              url: 'https://www.semanticscholar.org/paper/DEMO_CW_2',
              label: 'Synthetic Citing Record',
            },
          ],
          lifetimeCitations: 2,
          isResearcherWork: false,
          deduplicatedFrom: [],
          matchConfidence: 'exact_doi',
        },
        {
          id: 'cw_cocite_1',
          providerIds: { openAlexId: 'https://openalex.org/W_SYNTH_3' },
          title: 'Scalable Geometric Pretraining across 10 Million AlphaFold Surfaces',
          normalizedTitle: 'scalable geometric pretraining across 10 million alphafold surfaces',
          authors: ['David Krueger', 'Hannah Weiss'],
          authorCountries: ['Germany', 'United Kingdom'],
          publicationYear: Y,
          venue: 'Bioinformatics Advances (Synthetic)',
          doi: '10.1000/synth.citing.2025.3',
          abstract: null,
          topics: ['Computational Biology', 'Geometric Deep Learning'],
          sourceLinks: [
            {
              provider: 'demo_fixture',
              url: 'https://www.semanticscholar.org/paper/DEMO_CW_3',
              label: 'Synthetic Citing Record',
            },
          ],
          lifetimeCitations: 5,
          isResearcherWork: false,
          deduplicatedFrom: [],
          matchConfidence: 'title_author_year',
        },
        {
          id: 'cw_cocite_2',
          providerIds: { openAlexId: 'https://openalex.org/W_SYNTH_4' },
          title: 'Laplacian Eigenmaps Revisited for Cryo-ET Subtomogram Averaging',
          normalizedTitle: 'laplacian eigenmaps revisited for cryo et subtomogram averaging',
          authors: ['Kenji Sato', 'Yuki Tanaka'],
          authorCountries: ['Japan'],
          publicationYear: Y,
          venue: 'Structural Microscopy Reports (Synthetic)',
          doi: '10.1000/synth.citing.2025.4',
          abstract: null,
          topics: ['Cryo-ET', 'Spectral Graph Theory'],
          sourceLinks: [
            {
              provider: 'demo_fixture',
              url: 'https://www.semanticscholar.org/paper/DEMO_CW_4',
              label: 'Synthetic Citing Record',
            },
          ],
          lifetimeCitations: 1,
          isResearcherWork: false,
          deduplicatedFrom: [],
          matchConfidence: 'title_author_year',
        },
        {
          id: 'cw_cocite_3',
          providerIds: { openAlexId: 'https://openalex.org/W_SYNTH_5' },
          title: 'Anisotropic Diffusion Priors for De Novo Antibody Loop Generation',
          normalizedTitle: 'anisotropic diffusion priors for de novo antibody loop generation',
          authors: ['Sophie Laurent', 'Marc Moreau'],
          authorCountries: ['France', 'Canada'],
          publicationYear: Y,
          venue: 'Machine Learning for Structural Biology (Synthetic)',
          doi: '10.1000/synth.citing.2025.5',
          abstract: null,
          topics: ['Protein Design', 'Diffusion Models'],
          sourceLinks: [
            {
              provider: 'demo_fixture',
              url: 'https://www.semanticscholar.org/paper/DEMO_CW_5',
              label: 'Synthetic Citing Record',
            },
          ],
          lifetimeCitations: 3,
          isResearcherWork: false,
          deduplicatedFrom: [],
          matchConfidence: 'title_author_year',
        },
        {
          id: 'cw_extra_6',
          providerIds: { openAlexId: 'https://openalex.org/W_SYNTH_6' },
          title: 'Benchmarking Equivariant Potentials on Membrane Ion Channels',
          normalizedTitle: 'benchmarking equivariant potentials on membrane ion channels',
          authors: ['Rebecca Stone', 'Liam O’Connor'],
          authorCountries: ['United Kingdom', 'United States'],
          publicationYear: Y,
          venue: 'Biophysical Computing (Synthetic)',
          doi: '10.1000/synth.citing.2025.6',
          abstract: null,
          topics: ['Computational Biology'],
          sourceLinks: [
            {
              provider: 'demo_fixture',
              url: 'https://www.semanticscholar.org/paper/DEMO_CW_6',
              label: 'Synthetic Citing Record',
            },
          ],
          lifetimeCitations: 0,
          isResearcherWork: false,
          deduplicatedFrom: [],
          matchConfidence: 'title_author_year',
        },
        {
          id: 'cw_extra_7',
          providerIds: { openAlexId: 'https://openalex.org/W_SYNTH_7' },
          title: 'Self-Consistent Spectral Alignment in Multi-Conformational Ensembles',
          normalizedTitle: 'self consistent spectral alignment in multi conformational ensembles',
          authors: ['Elena Vance', 'Sora Takahashi'],
          authorCountries: ['United States', 'Japan'],
          publicationYear: Y,
          venue: 'Preprint Archive (Synthetic Self-Citation Record)',
          doi: '10.1000/synth.citing.2025.7',
          abstract: null,
          topics: ['Computational Biology'],
          sourceLinks: [
            {
              provider: 'demo_fixture',
              url: 'https://www.semanticscholar.org/paper/DEMO_CW_7',
              label: 'Synthetic Citing Record',
            },
          ],
          lifetimeCitations: 0,
          isResearcherWork: false,
          deduplicatedFrom: [],
          matchConfidence: 'title_author_year',
        },
        {
          id: 'cw_extra_8',
          providerIds: { openAlexId: 'https://openalex.org/W_SYNTH_8' },
          title: 'Fast Surface Patch Matching forPeptide Macrocycles',
          normalizedTitle: 'fast surface patch matching for peptide macrocycles',
          authors: ['Nadia Al-Mansoor'],
          authorCountries: ['Switzerland'],
          publicationYear: Y,
          venue: 'Journal of Medicinal Informatics (Synthetic)',
          doi: '10.1000/synth.citing.2025.8',
          abstract: null,
          topics: ['Drug Discovery'],
          sourceLinks: [
            {
              provider: 'demo_fixture',
              url: 'https://www.semanticscholar.org/paper/DEMO_CW_8',
              label: 'Synthetic Citing Record',
            },
          ],
          lifetimeCitations: 1,
          isResearcherWork: false,
          deduplicatedFrom: [],
          matchConfidence: 'title_author_year',
        },
        {
          id: 'cw_extra_9',
          providerIds: { openAlexId: 'https://openalex.org/W_SYNTH_9' },
          title: 'Heat-Kernel Denoising of Single-Cell Spatial Transcriptomic Graphs',
          normalizedTitle: 'heat kernel denoising of single cell spatial transcriptomic graphs',
          authors: ['Carlos Mendez', 'Ines Silva'],
          authorCountries: ['Spain'],
          publicationYear: Y,
          venue: 'Genome Graph Methods (Synthetic)',
          doi: '10.1000/synth.citing.2025.9',
          abstract: null,
          topics: ['Single-Cell Genomics', 'Spectral Graph Theory'],
          sourceLinks: [
            {
              provider: 'demo_fixture',
              url: 'https://www.semanticscholar.org/paper/DEMO_CW_9',
              label: 'Synthetic Citing Record',
            },
          ],
          lifetimeCitations: 2,
          isResearcherWork: false,
          deduplicatedFrom: [],
          matchConfidence: 'title_author_year',
        },
        {
          id: 'cw_extra_10',
          providerIds: { openAlexId: 'https://openalex.org/W_SYNTH_10' },
          title: 'Topological Descriptors for Acoustic Metamaterial Bandgaps',
          normalizedTitle: 'topological descriptors for acoustic metamaterial bandgaps',
          authors: ['Jun-Ho Kim'],
          authorCountries: ['South Korea'],
          publicationYear: Y,
          venue: 'Physical Review Materials Informatics (Synthetic)',
          doi: '10.1000/synth.citing.2025.10',
          abstract: null,
          topics: ['Acoustic Metamaterials', 'Spectral Graph Theory'],
          sourceLinks: [
            {
              provider: 'demo_fixture',
              url: 'https://www.semanticscholar.org/paper/DEMO_CW_10',
              label: 'Synthetic Citing Record',
            },
          ],
          lifetimeCitations: 0,
          isResearcherWork: false,
          deduplicatedFrom: [],
          matchConfidence: 'title_author_year',
        },
      ],
      citationEdges: [
        // 9 citations to rw_vance_2019_gnn in Y
        ...['cw_robotics_polymer_2025', 'cw_cocite_1', 'cw_cocite_2', 'cw_cocite_3', 'cw_extra_6', 'cw_extra_7', 'cw_extra_8', 'cw_extra_9', 'cw_extra_10'].map(
          (cid, idx) => ({
            id: `edge_2019_${idx}`,
            citingWorkId: cid,
            citedWorkId: 'rw_vance_2019_gnn',
            citingPublicationYear: Y,
            provider: 'demo_fixture' as const,
            provenance: {
              retrievedAt: cutoff,
              queryDescription: `Synthetic Cited-by query for rw_vance_2019_gnn in ${Y}`,
              isSelfCitation: cid === 'cw_extra_7',
              matchConfidence: 'exact_doi' as const,
            },
          })
        ),
        // 7 citations to rw_vance_2018_spectral in Y (including 4 co-citations with rw_vance_2019_gnn)
        ...['cw_fresco_archaeometry_2025', 'cw_cocite_1', 'cw_cocite_2', 'cw_cocite_3', 'cw_extra_7', 'cw_extra_9', 'cw_extra_10'].map(
          (cid, idx) => ({
            id: `edge_2018_${idx}`,
            citingWorkId: cid,
            citedWorkId: 'rw_vance_2018_spectral',
            citingPublicationYear: Y,
            provider: 'demo_fixture' as const,
            provenance: {
              retrievedAt: cutoff,
              queryDescription: `Synthetic Cited-by query for rw_vance_2018_spectral in ${Y}`,
              isSelfCitation: cid === 'cw_extra_7',
              matchConfidence: 'exact_doi' as const,
            },
          })
        ),
        // 3 citations to rw_vance_2020_reunion_base in Y
        ...['cw_extra_6', 'cw_extra_7', 'cw_extra_8'].map((cid, idx) => ({
          id: `edge_2020_${idx}`,
          citingWorkId: cid,
          citedWorkId: 'rw_vance_2020_reunion_base',
          citingPublicationYear: Y,
          provider: 'demo_fixture' as const,
          provenance: {
            retrievedAt: cutoff,
            queryDescription: `Synthetic Cited-by query for rw_vance_2020_reunion_base in ${Y}`,
            isSelfCitation: cid === 'cw_extra_7',
            matchConfidence: 'title_author_year' as const,
          },
        })),
        // Early citations to Y publications
        ...['cw_cocite_1', 'cw_cocite_3', 'cw_extra_8'].map((cid, idx) => ({
          id: `edge_2025a_${idx}`,
          citingWorkId: cid,
          citedWorkId: 'rw_vance_2025_allostery',
          citingPublicationYear: Y,
          provider: 'demo_fixture' as const,
          provenance: {
            retrievedAt: cutoff,
            queryDescription: `Synthetic Cited-by query for rw_vance_2025_allostery in ${Y}`,
            isSelfCitation: false,
            matchConfidence: 'title_author_year' as const,
          },
        })),
      ],
      evidences: [
        {
          id: 'ev_demo_helped_build_1',
          type: 'citation_passage',
          exactPassage:
            '[Synthetic Demo Passage] We directly adapt the equivariant message-passing layer of Vance et al. and implement their sparse neighborhood pruning schedule inside our closed-loop polymer synthesis controller, reducing surrogate evaluation time by 64%.',
          intentLabel: 'adopted_method',
          sourceWorkIds: ['cw_robotics_polymer_2025', 'rw_vance_2019_gnn'],
          citingWorkId: 'cw_robotics_polymer_2025',
          citedWorkId: 'rw_vance_2019_gnn',
          sourceUrl: 'https://www.semanticscholar.org/paper/DEMO_CW_1',
          locator: 'Section 3.2 (Surrogate Architecture), p. 4 [Synthetic Demo]',
          provider: 'demo_fixture',
          retrievedAt: cutoff,
        },
        {
          id: 'ev_demo_unexpected_1',
          type: 'citation_passage',
          exactPassage:
            '[Synthetic Demo Passage] Building on Vance and Okafor’s heat-kernel spectral diffusion operators, we reconstruct degraded azurite and cinnabar pigment layers from noisy hyperspectral reflectance scans of 15th-century frescoes without physical sampling.',
          intentLabel: 'extends',
          sourceWorkIds: ['cw_fresco_archaeometry_2025', 'rw_vance_2018_spectral'],
          citingWorkId: 'cw_fresco_archaeometry_2025',
          citedWorkId: 'rw_vance_2018_spectral',
          sourceUrl: 'https://www.semanticscholar.org/paper/DEMO_CW_2',
          locator: 'Section 2.1 (Manifold Recovery), p. 3 [Synthetic Demo]',
          provider: 'demo_fixture',
          retrievedAt: cutoff,
        },
        {
          id: 'ev_demo_abs_2025a',
          type: 'publication_abstract',
          exactPassage:
            'By uniting spectral manifold diffusion with cryo-EM conformational ensembles, we resolve millisecond allosteric transition pathways across heterogeneous protein complexes.',
          intentLabel: null,
          sourceWorkIds: ['rw_vance_2025_allostery'],
          sourceUrl: 'https://www.semanticscholar.org/paper/rw_vance_2025_allostery',
          locator: 'Abstract [Synthetic Demo]',
          provider: 'demo_fixture',
          retrievedAt: cutoff,
        },
        {
          id: 'ev_demo_abs_2025b',
          type: 'publication_abstract',
          exactPassage:
            'We formulate flexible receptor-ligand docking as conditional Riemannian flow matching over SE(3) torsion coordinates, cutting inference latency by an order of magnitude.',
          intentLabel: null,
          sourceWorkIds: ['rw_vance_2025_pocket_flow'],
          sourceUrl: 'https://www.semanticscholar.org/paper/rw_vance_2025_pocket_flow',
          locator: 'Abstract [Synthetic Demo]',
          provider: 'demo_fixture',
          retrievedAt: cutoff,
        },
        {
          id: 'ev_demo_abs_2025c',
          type: 'publication_abstract',
          exactPassage:
            'We release OpenBind-3D, an open benchmark of 48,000 covalent complex structures paired with out-of-distribution scaffold splits and conformal uncertainty metrics.',
          intentLabel: null,
          sourceWorkIds: ['rw_vance_2025_benchmark'],
          sourceUrl: 'https://www.semanticscholar.org/paper/rw_vance_2025_benchmark',
          locator: 'Abstract [Synthetic Demo]',
          provider: 'demo_fixture',
          retrievedAt: cutoff,
        },
      ],
    };

    const prerecordedLlmJson = JSON.stringify({
      candidates: [
        {
          kind: 'helped_build',
          eyebrow: `${Y} · YOU HELPED SOMEONE BUILD SOMETHING`,
          headline:
            'An autonomous robotics lab used your sparse equivariant layer to synthesize polymers.',
          conciseBody:
            'Lindqvist & Zhou adapted your multiscale protein message-passing architecture directly into a closed-loop materials discovery controller:',
          claimType: 'adopted_method_passage',
          referencedWorkIds: ['rw_vance_2019_gnn', 'cw_robotics_polymer_2025'],
          referencedMetricIds: [],
          referencedEvidenceIds: ['ev_demo_helped_build_1'],
          exactQuoteUsed:
            '[Synthetic Demo Passage] We directly adapt the equivariant message-passing layer of Vance et al. and implement their sparse neighborhood pruning schedule inside our closed-loop polymer synthesis controller, reducing surrogate evaluation time by 64%.',
          eligibilityRationale:
            'Supported by a retrieved synthetic passage demonstrating direct implementation of the pruning schedule and message-passing kernel.',
          suggestedVisual: 'quotation',
          visualData: {
            citedTitle: 'Equivariant Message Passing on Multiscale Protein Interaction Graphs',
            citingTitle: 'Closed-Loop Autonomous Polymer Synthesis with Graph Kernel Surrogates',
            locator: 'Section 3.2 (Surrogate Architecture), p. 4 [Synthetic Demo]',
          },
          importanceScore: 0.98,
        },
        {
          kind: 'unexpected_connection',
          eyebrow: `${Y} · AN UNEXPECTED CONNECTION`,
          headline:
            'From molecular manifolds to 15th-century Italian frescoes: your spectral kernels crossed into archaeometry.',
          conciseBody:
            'Cultural heritage researchers Rossi & Conti applied your noisy manifold diffusion operators to recover subsurface fresco pigments from hyperspectral scans:',
          claimType: 'cross_field_connection',
          referencedWorkIds: ['rw_vance_2018_spectral', 'cw_fresco_archaeometry_2025'],
          referencedMetricIds: [],
          referencedEvidenceIds: ['ev_demo_unexpected_1'],
          exactQuoteUsed:
            '[Synthetic Demo Passage] Building on Vance and Okafor’s heat-kernel spectral diffusion operators, we reconstruct degraded azurite and cinnabar pigment layers from noisy hyperspectral reflectance scans of 15th-century frescoes without physical sampling.',
          eligibilityRationale:
            'Links a geometric learning paper to a cultural heritage & archaeometry citing paper via a verified passage.',
          suggestedVisual: 'quotation',
          visualData: {
            distantField: 'Cultural Heritage & Archaeometry',
            citedTitle: 'Spectral Diffusion Kernels for Noisy Manifold Reconstruction',
            citingTitle: 'Non-Invasive Hyperspectral Recovery of Subsurface Fresco Pigments',
          },
          importanceScore: 0.96,
        },
        {
          kind: 'three_ideas',
          eyebrow: `YOUR ${Y} IN THREE IDEAS`,
          headline:
            'Your year in three ideas: Cryo-EM Spectral Ensembles, Riemannian Flow Docking, and Calibrated Benchmarks.',
          conciseBody: `Across your 3 publications in ${Y}, titles and abstracts wove together dynamics, generative docking, and rigorous uncertainty evaluation.`,
          claimType: 'theme_synthesis',
          referencedWorkIds: [
            'rw_vance_2025_allostery',
            'rw_vance_2025_pocket_flow',
            'rw_vance_2025_benchmark',
          ],
          referencedMetricIds: ['metric_publications_in_y'],
          referencedEvidenceIds: [
            'ev_demo_abs_2025a',
            'ev_demo_abs_2025b',
            'ev_demo_abs_2025c',
          ],
          exactQuoteUsed: null,
          eligibilityRationale:
            'Synthesized from the titles and abstracts of 3 researcher publications in the target year.',
          suggestedVisual: 'theme_group',
          visualData: {
            basis: 'titles_and_abstracts',
            themes: [
              {
                title: 'Spectral Ensembles for Cryo-EM Allostery',
                description:
                  'Resolving millisecond conformational transition pathways across heterogeneous protein complexes.',
                workIds: ['rw_vance_2025_allostery'],
              },
              {
                title: 'Riemannian Flow Matching for Docking',
                description:
                  'Fast equivariant ligand-receptor coordinate refinement over SE(3) torsion spaces.',
                workIds: ['rw_vance_2025_pocket_flow'],
              },
              {
                title: 'Uncertainty-Calibrated Covalent Benchmarks',
                description:
                  'Out-of-distribution scaffold splits and conformal calibration across 48,000 complexes.',
                workIds: ['rw_vance_2025_benchmark'],
              },
            ],
          },
          importanceScore: 0.95,
        },
        {
          kind: 'open_discovery',
          eyebrow: `${Y} · TWO THREADS CONVERGED`,
          headline:
            'Two earlier threads—spectral diffusion (2018) and allosteric energy landscapes (2020)—converged in your 2025 Cryo-EM study.',
          conciseBody:
            'After pursuing spectral kernels and allosteric pocket modeling in separate papers years ago, your 2025 publication with Sora Takahashi brought both threads together.',
          claimType: 'open_pattern',
          referencedWorkIds: [
            'rw_vance_2018_spectral',
            'rw_vance_2020_reunion_base',
            'rw_vance_2025_allostery',
          ],
          referencedMetricIds: ['metric_publications_in_y'],
          referencedEvidenceIds: ['ev_demo_abs_2025a'],
          exactQuoteUsed: null,
          eligibilityRationale:
            'Supported by comparing the 2018 spectral diffusion work and 2020 allostery work with the 2025 abstract uniting both.',
          suggestedVisual: 'comparison',
          visualData: {
            earlierTopics: ['Spectral Diffusion Kernels (2018)', 'Allosteric Energy Landscapes (2020)'],
            newTopicsInY: ['Unified Cryo-EM Spectral Allostery (2025)'],
          },
          importanceScore: 0.91,
        },
      ],
    });

    return {
      dataset,
      demoLabel: 'Synthetic Demo Fixture · Established Researcher (Dr. Elena Vance)',
      prerecordedLlmJson,
    };
  }

  if (demoId === 'early_career') {
    const dataset: NormalizedDataset = {
      researcher: {
        id: 'res_demo_silva',
        name: 'Dr. Mateo Silva',
        affiliation: 'Civic Accessibility & Interaction Lab (Synthetic Demo Fixture)',
        submittedUrl: 'https://www.semanticscholar.org/author/Mateo-Silva/1000002',
        canonicalUrl: 'https://www.semanticscholar.org/author/1000002',
        semanticScholarAuthorId: '1000002',
        interests: ['Accessible Computing', 'Human-Centered AI', 'Tactile Interfaces'],
        isDemo: true,
      },
      targetYear: Y,
      isCurrentYear,
      retrievalCutoff: cutoff,
      excludedUnknownYearCitations: 0,
      paginationTruncated: false,
      inspectedPapersCount: 4,
      totalProfilePapersCount: 4,
      coverageWarnings: [
        'SYNTHETIC DEMO FIXTURE: All papers, counts, and citation passages in this demo are synthetic examples for offline evaluation.',
      ],
      dataSources: [
        {
          provider: 'Synthetic Demo Fixture (Semantic Scholar Academic Graph Path)',
          role: 'Primary publication list, abstracts, citation contexts & annual citing works',
          status: 'used',
          note: 'Synthetic early-career profile.',
        },
        {
          provider: 'Synthetic Demo Fixture (OpenAlex Geography Path)',
          role: 'Synthetic citing-author institutional countries',
          status: 'used',
          note: 'Synthetic passages clearly labeled.',
        },
      ],
      works: [
        {
          id: 'rw_silva_2023_tactile',
          providerIds: { scholarCitationId: 'silva:2023' },
          title: 'Low-Latency Tactile Earcons for Non-Visual Data Exploration',
          normalizedTitle: 'low latency tactile earcons for non visual data exploration',
          authors: ['Mateo Silva', 'Dana Rosen'],
          authorCountries: ['United States'],
          publicationYear: Y - 2,
          venue: 'ASSETS Accessible Computing (Synthetic)',
          doi: '10.1000/synth.silva.2023',
          abstract:
            'We design sub-30ms vibrotactile earcons that enable blind and low-vision analysts to inspect scatterplots and time-series outliers.',
          topics: ['Accessible Computing', 'Haptic Interfaces'],
          sourceLinks: [
            {
              provider: 'demo_fixture',
              url: 'https://www.semanticscholar.org/paper/rw_silva_2023_tactile',
              label: 'Synthetic Semantic Scholar Record',
            },
          ],
          lifetimeCitations: 11,
          annualCountsByYear: { [Y - 2]: 2, [Y - 1]: 4, [Y]: 5 },
          isResearcherWork: true,
          deduplicatedFrom: [],
          matchConfidence: 'primary',
        },
        {
          id: 'rw_silva_2024_screenreader',
          providerIds: { scholarCitationId: 'silva:2024' },
          title: 'Conversational Repair Strategies When Screen Readers Meet Web Agents',
          normalizedTitle: 'conversational repair strategies when screen readers meet web agents',
          authors: ['Mateo Silva', 'Dana Rosen'],
          authorCountries: ['United States'],
          publicationYear: Y - 1,
          venue: 'CHI Human Factors in Computing (Synthetic)',
          doi: '10.1000/synth.silva.2024',
          abstract:
            'An empirical study of how screen-reader users recover from DOM state desynchronization during agentic web tasks.',
          topics: ['Accessible Computing', 'Human-Centered AI'],
          sourceLinks: [
            {
              provider: 'demo_fixture',
              url: 'https://www.semanticscholar.org/paper/rw_silva_2024_screenreader',
              label: 'Synthetic Semantic Scholar Record',
            },
          ],
          lifetimeCitations: 6,
          annualCountsByYear: { [Y - 1]: 2, [Y]: 4 },
          isResearcherWork: true,
          deduplicatedFrom: [],
          matchConfidence: 'primary',
        },
        {
          id: 'rw_silva_2025_braille_cad',
          providerIds: { scholarCitationId: 'silva:2025a' },
          title: 'TactileCAD: Co-Designing Refreshable Pin-Matrix Workflows for 3D Modeling',
          normalizedTitle: 'tactilecad co designing refreshable pin matrix workflows for 3d modeling',
          authors: ['Mateo Silva', 'Kofi Mensah', 'Anya Patel'],
          authorCountries: ['United States', 'Canada'],
          publicationYear: Y,
          venue: 'UIST Symposium on User Interface Software (Synthetic)',
          doi: '10.1000/synth.silva.2025a',
          abstract:
            'We introduce TactileCAD, a bidirectional pin-matrix and spatial audio workspace co-designed with blind mechanical engineers.',
          topics: ['Tactile Fabrication', 'Accessible Computing'],
          sourceLinks: [
            {
              provider: 'demo_fixture',
              url: 'https://www.semanticscholar.org/paper/rw_silva_2025_braille_cad',
              label: 'Synthetic Semantic Scholar Record',
            },
          ],
          lifetimeCitations: 2,
          annualCountsByYear: { [Y]: 2 },
          isResearcherWork: true,
          deduplicatedFrom: [],
          matchConfidence: 'primary',
        },
        {
          id: 'rw_silva_2025_audit',
          providerIds: { scholarCitationId: 'silva:2025b' },
          title: 'Participatory Latency Audits for Live Captioning in Multilingual Classrooms',
          normalizedTitle: 'participatory latency audits for live captioning in multilingual classrooms',
          authors: ['Mateo Silva', 'Anya Patel'],
          authorCountries: ['United States'],
          publicationYear: Y,
          venue: 'CSCW Cooperative Work (Synthetic)',
          doi: '10.1000/synth.silva.2025b',
          abstract:
            'We partner with deaf and hard-of-hearing students across bilingual seminars to audit real-time ASR captioning drift and turn-taking lag.',
          topics: ['Participatory AI Auditing', 'Educational Accessibility'],
          sourceLinks: [
            {
              provider: 'demo_fixture',
              url: 'https://www.semanticscholar.org/paper/rw_silva_2025_audit',
              label: 'Synthetic Semantic Scholar Record',
            },
          ],
          lifetimeCitations: 1,
          annualCountsByYear: { [Y]: 1 },
          isResearcherWork: true,
          deduplicatedFrom: [],
          matchConfidence: 'primary',
        },
        // Citing works in Y
        ...Array.from({ length: 6 }, (_, idx) => ({
          id: `cw_silva_${idx + 1}`,
          providerIds: { openAlexId: `https://openalex.org/W_SILVA_${idx + 1}` },
          title:
            idx === 0
              ? 'OpenSonify: A Browser Extension for Real-Time Chart Sonification and Haptics'
              : `Accessible Interaction Study #${idx + 1} (Synthetic)`,
          normalizedTitle: `accessible interaction study ${idx + 1}`,
          authors: idx === 0 ? ['Elena Novak', 'Samir Khan'] : [`Citing Author ${idx + 1}`],
          authorCountries: idx % 2 === 0 ? ['United States', 'Canada'] : ['United Kingdom'],
          publicationYear: Y,
          venue: 'ACM Transactions on Accessible Computing (Synthetic)',
          doi: `10.1000/synth.silva.cw.${idx + 1}`,
          abstract: null,
          topics: ['Accessible Computing'],
          sourceLinks: [
            {
              provider: 'demo_fixture' as const,
              url: `https://www.semanticscholar.org/paper/DEMO_SILVA_CW_${idx + 1}`,
              label: 'Synthetic Citing Record',
            },
          ],
          lifetimeCitations: 1,
          isResearcherWork: false,
          deduplicatedFrom: [],
          matchConfidence: 'exact_doi' as const,
        })),
      ],
      citationEdges: [
        // 5 citations to 2023 paper
        ...['cw_silva_1', 'cw_silva_2', 'cw_silva_3', 'cw_silva_4', 'cw_silva_5'].map(
          (cid, i) => ({
            id: `edge_silva_23_${i}`,
            citingWorkId: cid,
            citedWorkId: 'rw_silva_2023_tactile',
            citingPublicationYear: Y,
            provider: 'demo_fixture' as const,
            provenance: {
              retrievedAt: cutoff,
              queryDescription: `Synthetic Cited-by query in ${Y}`,
              isSelfCitation: false,
              matchConfidence: 'exact_doi' as const,
            },
          })
        ),
        // 4 citations to 2024 paper
        ...['cw_silva_2', 'cw_silva_3', 'cw_silva_5', 'cw_silva_6'].map((cid, i) => ({
          id: `edge_silva_24_${i}`,
          citingWorkId: cid,
          citedWorkId: 'rw_silva_2024_screenreader',
          citingPublicationYear: Y,
          provider: 'demo_fixture' as const,
          provenance: {
            retrievedAt: cutoff,
            queryDescription: `Synthetic Cited-by query in ${Y}`,
            isSelfCitation: false,
            matchConfidence: 'exact_doi' as const,
          },
        })),
        // 2 citations to 2025a paper
        ...['cw_silva_1', 'cw_silva_6'].map((cid, i) => ({
          id: `edge_silva_25a_${i}`,
          citingWorkId: cid,
          citedWorkId: 'rw_silva_2025_braille_cad',
          citingPublicationYear: Y,
          provider: 'demo_fixture' as const,
          provenance: {
            retrievedAt: cutoff,
            queryDescription: `Synthetic Cited-by query in ${Y}`,
            isSelfCitation: false,
            matchConfidence: 'exact_doi' as const,
          },
        })),
      ],
      evidences: [
        {
          id: 'ev_silva_helped_build',
          type: 'citation_passage',
          exactPassage:
            '[Synthetic Demo Passage] We implement the sub-30ms vibrotactile earcon encoding introduced by Silva and Rosen (2023) directly inside OpenSonify’s WebHID driver to signal outlier clusters during keyboard sweep navigation.',
          intentLabel: 'adopted_method',
          sourceWorkIds: ['cw_silva_1', 'rw_silva_2023_tactile'],
          citingWorkId: 'cw_silva_1',
          citedWorkId: 'rw_silva_2023_tactile',
          sourceUrl: 'https://www.semanticscholar.org/paper/DEMO_SILVA_CW_1',
          locator: 'Section 4.1 (WebHID Tactile Driver), p. 6 [Synthetic Demo]',
          provider: 'demo_fixture',
          retrievedAt: cutoff,
        },
        {
          id: 'ev_silva_abs_25a',
          type: 'publication_abstract',
          exactPassage:
            'We introduce TactileCAD, a bidirectional pin-matrix and spatial audio workspace co-designed with blind mechanical engineers.',
          intentLabel: null,
          sourceWorkIds: ['rw_silva_2025_braille_cad'],
          sourceUrl: 'https://www.semanticscholar.org/paper/rw_silva_2025_braille_cad',
          locator: 'Abstract [Synthetic Demo]',
          provider: 'demo_fixture',
          retrievedAt: cutoff,
        },
        {
          id: 'ev_silva_abs_25b',
          type: 'publication_abstract',
          exactPassage:
            'We partner with deaf and hard-of-hearing students across bilingual seminars to audit real-time ASR captioning drift and turn-taking lag.',
          intentLabel: null,
          sourceWorkIds: ['rw_silva_2025_audit'],
          sourceUrl: 'https://www.semanticscholar.org/paper/rw_silva_2025_audit',
          locator: 'Abstract [Synthetic Demo]',
          provider: 'demo_fixture',
          retrievedAt: cutoff,
        },
      ],
    };

    // Note how the prerecorded LLM proposes 2 ideas ("Your year in two ideas") matching the 2 papers in Y!
    const prerecordedLlmJson = JSON.stringify({
      candidates: [
        {
          kind: 'helped_build',
          eyebrow: `${Y} · YOU HELPED SOMEONE BUILD SOMETHING`,
          headline:
            'OpenSonify implemented your sub-30ms vibrotactile earcons in a browser extension.',
          conciseBody:
            'Novak & Khan built directly on your 2023 tactile encoding to help blind analysts feel data outliers in real time:',
          claimType: 'adopted_method_passage',
          referencedWorkIds: ['rw_silva_2023_tactile', 'cw_silva_1'],
          referencedMetricIds: [],
          referencedEvidenceIds: ['ev_silva_helped_build'],
          exactQuoteUsed:
            '[Synthetic Demo Passage] We implement the sub-30ms vibrotactile earcon encoding introduced by Silva and Rosen (2023) directly inside OpenSonify’s WebHID driver to signal outlier clusters during keyboard sweep navigation.',
          eligibilityRationale:
            'Supported by an explicit implementation passage in a 2025 citing work.',
          suggestedVisual: 'quotation',
          visualData: {
            citedTitle: 'Low-Latency Tactile Earcons for Non-Visual Data Exploration',
            citingTitle:
              'OpenSonify: A Browser Extension for Real-Time Chart Sonification and Haptics',
            locator: 'Section 4.1 (WebHID Tactile Driver), p. 6 [Synthetic Demo]',
          },
          importanceScore: 0.97,
        },
        {
          kind: 'three_ideas',
          eyebrow: `YOUR ${Y} IN TWO IDEAS`,
          headline:
            'Your year in two ideas: Refreshable 3D Tactile CAD & Participatory Captioning Audits.',
          conciseBody: `Across your 2 publications in ${Y}, your work paired hardware co-design for blind engineers with community-led classroom ASR audits.`,
          claimType: 'theme_synthesis',
          referencedWorkIds: ['rw_silva_2025_braille_cad', 'rw_silva_2025_audit'],
          referencedMetricIds: ['metric_publications_in_y'],
          referencedEvidenceIds: ['ev_silva_abs_25a', 'ev_silva_abs_25b'],
          exactQuoteUsed: null,
          eligibilityRationale:
            'Headline adapted to two ideas because the researcher published 2 works in the selected year.',
          suggestedVisual: 'theme_group',
          visualData: {
            basis: 'titles_and_abstracts',
            themes: [
              {
                title: 'Pin-Matrix 3D Modeling Workflows',
                description:
                  'Co-designing bidirectional refreshable tactile and spatial-audio CAD tools.',
                workIds: ['rw_silva_2025_braille_cad'],
              },
              {
                title: 'Participatory Classroom Captioning Audits',
                description:
                  'Measuring real-time multilingual ASR caption drift and turn-taking latency with DHH students.',
                workIds: ['rw_silva_2025_audit'],
              },
            ],
          },
          importanceScore: 0.94,
        },
      ],
    });

    return {
      dataset,
      demoLabel: 'Synthetic Demo Fixture · Early-Career Researcher (Dr. Mateo Silva)',
      prerecordedLlmJson,
    };
  }

  // Sparse / incomplete profile: Jordan Chen
  const dataset: NormalizedDataset = {
    researcher: {
      id: 'res_demo_chen',
      name: 'Jordan Chen',
      affiliation: 'Independent Cryptography Group (Synthetic Demo Fixture)',
      submittedUrl: 'https://www.semanticscholar.org/author/Jordan-Chen/1000003',
      canonicalUrl: 'https://www.semanticscholar.org/author/1000003',
      semanticScholarAuthorId: '1000003',
      interests: ['Lattice Cryptography', 'Zero-Knowledge Proofs'],
      isDemo: true,
    },
    targetYear: Y,
    isCurrentYear,
    retrievalCutoff: cutoff,
    excludedUnknownYearCitations: 1,
    paginationTruncated: true,
    inspectedPapersCount: 2,
    totalProfilePapersCount: 3,
    coverageWarnings: [
      'SYNTHETIC DEMO FIXTURE: Sparse profile fixture demonstrating honest scope and zero filler cards.',
      'Inspected 2 of 3 profile publications due to simulated fetch cap; definitive rankings are suppressed.',
      `Excluded 1 citing record without a verifiable publication year from ${Y} totals.`,
      'Abstract metadata was unavailable for the 2025 publication.',
    ],
    dataSources: [
      {
        provider: 'Synthetic Demo Fixture (Semantic Scholar Academic Graph Path)',
        role: 'Primary publication list & annual citing works (Partial)',
        status: 'partial',
        note: 'Simulated bounded pagination (2 of 3 profile works inspected; only 1 "discussed-only" passage found).',
      },
    ],
    works: [
      {
        id: 'rw_chen_2023_lattice',
        providerIds: { scholarCitationId: 'chen:2023' },
        title: 'Compact Lattice Commitments with Post-Quantum Binding',
        normalizedTitle: 'compact lattice commitments with post quantum binding',
        authors: ['Jordan Chen'],
        authorCountries: [],
        publicationYear: Y - 2,
        venue: 'Journal of Cryptographic Primitives (Synthetic)',
        doi: '10.1000/synth.chen.2023',
        abstract: null,
        topics: ['Lattice Cryptography'],
        sourceLinks: [
          {
            provider: 'demo_fixture',
            url: 'https://www.semanticscholar.org/paper/rw_chen_2023_lattice',
            label: 'Synthetic Semantic Scholar Record',
          },
        ],
        lifetimeCitations: 3,
        annualCountsByYear: { [Y - 2]: 0, [Y - 1]: 1, [Y]: 2 },
        isResearcherWork: true,
        deduplicatedFrom: [],
        matchConfidence: 'primary',
      },
      {
        id: 'rw_chen_2025_folding',
        providerIds: { scholarCitationId: 'chen:2025' },
        title: 'Notes on Succinct Folding Schemes over Ring-LWE',
        normalizedTitle: 'notes on succinct folding schemes over ring lwe',
        authors: ['Jordan Chen'],
        authorCountries: [],
        publicationYear: Y,
        venue: 'Cryptology ePrint Report (Synthetic)',
        doi: null,
        abstract: null, // Intentionally missing abstract!
        topics: ['Zero-Knowledge Proofs'],
        sourceLinks: [
          {
            provider: 'demo_fixture',
            url: 'https://www.semanticscholar.org/paper/rw_chen_2025_folding',
            label: 'Synthetic Semantic Scholar Record',
          },
        ],
        lifetimeCitations: 0,
        annualCountsByYear: { [Y]: 0 },
        isResearcherWork: true,
        deduplicatedFrom: [],
        matchConfidence: 'primary',
      },
      {
        id: 'cw_chen_1',
        providerIds: {},
        title: 'A Survey of Post-Quantum Polynomial Commitments',
        normalizedTitle: 'a survey of post quantum polynomial commitments',
        authors: ['Alex Rivera'],
        authorCountries: [],
        publicationYear: Y,
        venue: 'Computing Surveys (Synthetic)',
        doi: null,
        abstract: null,
        topics: ['Lattice Cryptography'],
        sourceLinks: [
          {
            provider: 'demo_fixture',
            url: 'https://www.semanticscholar.org/paper/DEMO_CHEN_CW_1',
            label: 'Synthetic Citing Record',
          },
        ],
        lifetimeCitations: 0,
        isResearcherWork: false,
        deduplicatedFrom: [],
        matchConfidence: 'title_author_year',
      },
      {
        id: 'cw_chen_2',
        providerIds: {},
        title: 'Batch Verification Bounds for Lattice Signatures',
        normalizedTitle: 'batch verification bounds for lattice signatures',
        authors: ['Morgan Lee'],
        authorCountries: [],
        publicationYear: Y,
        venue: 'Security Letters (Synthetic)',
        doi: null,
        abstract: null,
        topics: ['Lattice Cryptography'],
        sourceLinks: [
          {
            provider: 'demo_fixture',
            url: 'https://www.semanticscholar.org/paper/DEMO_CHEN_CW_2',
            label: 'Synthetic Citing Record',
          },
        ],
        lifetimeCitations: 0,
        isResearcherWork: false,
        deduplicatedFrom: [],
        matchConfidence: 'title_author_year',
      },
    ],
    citationEdges: [
      {
        id: 'edge_chen_1',
        citingWorkId: 'cw_chen_1',
        citedWorkId: 'rw_chen_2023_lattice',
        citingPublicationYear: Y,
        provider: 'demo_fixture',
        provenance: {
          retrievedAt: cutoff,
          queryDescription: `Synthetic Cited-by query in ${Y}`,
          isSelfCitation: false,
          matchConfidence: 'title_author_year',
        },
      },
      {
        id: 'edge_chen_2',
        citingWorkId: 'cw_chen_2',
        citedWorkId: 'rw_chen_2023_lattice',
        citingPublicationYear: Y,
        provider: 'demo_fixture',
        provenance: {
          retrievedAt: cutoff,
          queryDescription: `Synthetic Cited-by query in ${Y}`,
          isSelfCitation: false,
          matchConfidence: 'title_author_year',
        },
      },
    ],
    evidences: [
      {
        id: 'ev_chen_discussed_only',
        type: 'citation_passage',
        exactPassage:
          '[Synthetic Demo Passage] For a general discussion of binding parameters in lattice-based schemes, see also Chen (2023) in related work.',
        intentLabel: 'discussed',
        sourceWorkIds: ['cw_chen_1', 'rw_chen_2023_lattice'],
        citingWorkId: 'cw_chen_1',
        citedWorkId: 'rw_chen_2023_lattice',
        sourceUrl: 'https://www.semanticscholar.org/paper/DEMO_CHEN_CW_1',
        locator: 'Section 1.2 (Related Work) [Synthetic Demo]',
        provider: 'demo_fixture',
        retrievedAt: cutoff,
      },
    ],
  };

  // Notice that even if an LLM tries to propose "helped_build" on a discussed-only passage, the validator rejects it!
  const prerecordedLlmJson = JSON.stringify({
    candidates: [
      {
        kind: 'helped_build',
        eyebrow: `${Y} · YOU HELPED SOMEONE BUILD SOMETHING`,
        headline: 'Rivera built on your lattice commitment scheme.',
        conciseBody: 'Mentioned in related work:',
        claimType: 'adopted_method_passage',
        referencedWorkIds: ['rw_chen_2023_lattice', 'cw_chen_1'],
        referencedMetricIds: [],
        referencedEvidenceIds: ['ev_chen_discussed_only'],
        exactQuoteUsed:
          '[Synthetic Demo Passage] For a general discussion of binding parameters in lattice-based schemes, see also Chen (2023) in related work.',
        eligibilityRationale: 'Attempted helped_build on discussed-only passage (should be rejected by validator).',
        suggestedVisual: 'quotation',
      },
    ],
  });

  return {
    dataset,
    demoLabel: 'Synthetic Demo Fixture · Sparse Profile (Jordan Chen)',
    prerecordedLlmJson,
  };
}
