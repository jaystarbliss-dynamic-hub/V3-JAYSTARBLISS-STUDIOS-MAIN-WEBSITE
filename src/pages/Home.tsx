import React from 'react';
import MainLayout from '../components/layout/MainLayout';
import SEO from '../components/ui/SEO';
import Hero from '../components/Hero';
import CorePillars from '../components/home/CorePillars';
import HomePromotionsCarousel from '../components/home/HomePromotionsCarousel';
import FeaturedPrograms from '../components/home/FeaturedPrograms';
import FeaturedServices from '../components/home/FeaturedServices';
import FeaturedPortfolio from '../components/home/FeaturedPortfolio';

import LearningMethod from '../components/home/LearningMethod';
import AudiencePathways from '../components/home/AudiencePathways';
import FinalCTA from '../components/home/FinalCTA';

const Home: React.FC = () => {
  return (
    <MainLayout>
      <SEO 
        title="Learn. Build. Create. Grow." 
        description="Jaystarbliss Studios delivers Digital Literacy for all ages—building a strong digital foundation for kids and adults worldwide, with a specialization in kids. Headquartered in Lagos, Nigeria."
        keywords="Jaystarbliss Studios, digital literacy for all ages, digital foundation for kids, online coding classes worldwide, robotics for kids, Lagos Nigeria HQ"
        canonical="https://jaystarblissstudios.com/"
      />
      <Hero />
      <CorePillars />
      <HomePromotionsCarousel />
      <FeaturedPrograms />
      <FeaturedServices />
      <FeaturedPortfolio />
      
      <LearningMethod />
      <AudiencePathways />
      <FinalCTA />
    </MainLayout>
  );
};

export default Home;
