import React from "react";
import { LocomotionControl } from "./LocomotionControl";

interface DrivingTabProps {
  activeKeys: string[];
}

export const DrivingTab: React.FC<DrivingTabProps> = ({ activeKeys }) => {
  return <LocomotionControl activeKeys={activeKeys} />;
};
